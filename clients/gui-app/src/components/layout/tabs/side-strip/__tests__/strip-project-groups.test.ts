/**
 * The By project view's grouping of the strip's items, and the order read off
 * it. The view through the real strip is `side-tab-strip.test.tsx`.
 */
import { describe, expect, it } from "vitest";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { Project } from "@/lib/projects/project-model";
import type { HeaderTab } from "@/stores/tabs/types";
import type { StripItemTabs } from "../strip-item-tabs";
import {
  projectVisualOrderOf,
  stripProjectGroupsOf,
  type StripProjectGroup,
} from "../strip-project-groups";

const TAB_FACTS = {
  route: "/",
  icon: null,
  canDuplicate: false,
  canOpenInNewWindow: false,
};

function epic(id: string): HeaderTab {
  return {
    ...TAB_FACTS,
    kind: "epic",
    id,
    epicId: id,
    hostId: null,
    name: id,
    canClose: true,
  };
}

function draft(id: string): HeaderTab {
  return { ...TAB_FACTS, kind: "draft", id, name: id };
}

const SETTINGS: HeaderTab = {
  ...TAB_FACTS,
  kind: "settings",
  id: "settings",
  name: "Settings",
  lastPath: null,
};

/** The strip's items in order, one per list of tabs, in no label. */
function stripOf(
  ...tabsPerItem: ReadonlyArray<ReadonlyArray<HeaderTab>>
): ReadonlyArray<StripItemTabs> {
  return tabsPerItem.map((tabs, stripIndex) => ({
    itemId: tabs.map((tab) => tab.id).join("+"),
    stripIndex,
    group: null,
    tabs,
  }));
}

function filed(
  id: string,
  archived: boolean,
  taskIds: ReadonlyArray<string>,
): Project {
  return projectFixture({
    id,
    name: id,
    archived,
    tasks: taskIds.map((taskId) => ({
      taskId,
      title: taskId,
      addedAt: 1,
      startedByMainChat: false,
    })),
  });
}

/** Each run as its lane and its items' ids, in the order drawn. */
function outline(
  groups: ReadonlyArray<StripProjectGroup>,
): ReadonlyArray<readonly [string, ReadonlyArray<string>]> {
  return groups.map((group) => [
    group.kind === "project" ? group.project.id : group.kind,
    group.items.map((item) => item.itemId),
  ]);
}

describe("stripProjectGroupsOf", () => {
  it("draws other tabs, then active projects in store order with empty ones, then archived ones with a tab, then the unfiled, each in strip order", () => {
    const groups = stripProjectGroupsOf({
      items: stripOf(
        [epic("old-task")],
        [epic("loose")],
        [epic("web-2")],
        [SETTINGS],
        [epic("web-1")],
      ),
      projects: [
        filed("shelved-idle", true, ["closed"]),
        filed("old", true, ["old-task"]),
        filed("web", false, ["web-1", "web-2"]),
        filed("empty", false, []),
      ],
      draftProjectIds: new Map(),
    });

    expect(outline(groups)).toEqual([
      ["other", ["settings"]],
      ["web", ["web-2", "web-1"]],
      ["empty", []],
      ["old", ["old-task"]],
      ["no-project", ["loose"]],
    ]);
  });

  it.each([
    { name: "a tab of its own", tabs: [epic("main")], itemId: "main" },
    {
      name: "a split pair",
      tabs: [epic("other"), epic("main")],
      itemId: "other+main",
    },
  ])(
    "puts the item holding the main chat's task first, as $name",
    ({ tabs, itemId }) => {
      const groups = stripProjectGroupsOf({
        items: stripOf([epic("first")], [epic("second")], tabs),
        projects: [
          {
            ...filed("web", false, ["first", "second", "other", "main"]),
            mainChat: {
              taskId: "main",
              chatId: "chat-main",
              hostId: "host-a",
              startedAt: 1,
            },
          },
        ],
        draftProjectIds: new Map(),
      });

      expect(outline(groups)).toEqual([["web", [itemId, "first", "second"]]]);
    },
  );

  it.each([
    { where: "nowhere", tabs: [epic("other")], unlisted: true },
    { where: "as a tab of its own", tabs: [epic("main")], unlisted: false },
    {
      where: "as the second half of a split listed under another project",
      tabs: [epic("other"), epic("main")],
      unlisted: true,
    },
  ])(
    "leaves the main chat unlisted in its project only while its run does not hold it: open $where",
    ({ tabs, unlisted }) => {
      const mainChat = {
        taskId: "main",
        chatId: "chat-main",
        hostId: "host-a",
        startedAt: 1,
      };
      const groups = stripProjectGroupsOf({
        items: stripOf(tabs),
        projects: [
          filed("api", false, ["other"]),
          { ...filed("web", false, ["main"]), mainChat },
        ],
        draftProjectIds: new Map(),
      });

      expect(
        groups.find(
          (group) => group.kind === "project" && group.project.id === "web",
        ),
      ).toMatchObject({ unlistedMainChat: unlisted ? mainChat : null });
    },
  );

  it("files a split pair under its first tab's project", () => {
    const groups = stripProjectGroupsOf({
      items: stripOf([epic("api-task"), epic("web-task")]),
      projects: [
        filed("web", false, ["web-task"]),
        filed("api", false, ["api-task"]),
      ],
      draftProjectIds: new Map(),
    });

    expect(outline(groups)).toEqual([
      ["web", []],
      ["api", ["api-task+web-task"]],
    ]);
  });

  it("files a draft under the project it is bound to, and in none when that project is gone", () => {
    const groups = stripProjectGroupsOf({
      items: stripOf([draft("bound")], [draft("orphan")]),
      projects: [filed("web", false, [])],
      draftProjectIds: new Map([
        ["bound", "web"],
        ["orphan", "deleted"],
      ]),
    });

    expect(outline(groups)).toEqual([
      ["web", ["bound"]],
      ["no-project", ["orphan"]],
    ]);
  });

  it.each([
    {
      when: "a project header is drawn",
      projects: [filed("web", false, [])],
      headed: true,
    },
    { when: "there are no projects", projects: [], headed: false },
    {
      when: "the only project is archived with no open tab",
      projects: [filed("old", true, [])],
      headed: false,
    },
  ])(
    "heads the unfiled run only when $when says so",
    ({ projects, headed }) => {
      const groups = stripProjectGroupsOf({
        items: stripOf([epic("loose")]),
        projects,
        draftProjectIds: new Map(),
      });

      expect(groups.at(-1)).toMatchObject({ kind: "no-project", headed });
    },
  );

  it("draws no unfiled run when every task is filed", () => {
    const groups = stripProjectGroupsOf({
      items: stripOf([epic("web-task")]),
      projects: [filed("web", false, ["web-task"])],
      draftProjectIds: new Map(),
    });

    expect(outline(groups)).toEqual([["web", ["web-task"]]]);
  });
});

describe("projectVisualOrderOf", () => {
  it("keys every tab in drawn order and offsets each item by the tabs before it", () => {
    const order = projectVisualOrderOf(
      stripProjectGroupsOf({
        items: stripOf([epic("loose")], [epic("a"), epic("b")]),
        projects: [filed("web", false, ["a"])],
        draftProjectIds: new Map(),
      }),
    );

    expect(order.keys).toEqual(["epic:a", "epic:b", "epic:loose"]);
    expect([...order.offsets]).toEqual([
      ["a+b", 0],
      ["loose", 2],
    ]);
  });
});
