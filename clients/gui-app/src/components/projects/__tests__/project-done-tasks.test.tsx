/**
 * The done fold of a project's Tasks tab, over the organization account fixture
 * and a stood-in read of the tasks themselves.
 */
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ListTaskLight,
  TaskContextResult,
} from "@traycer/protocol/host/epic/unary-schemas";
import { ProjectTasksTab } from "@/components/projects/project-tasks-tab";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";
import { HostRuntimeTestProvider } from "@/lib/host/__tests__/host-runtime-test-provider";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useProjectsStore } from "@/stores/projects/projects-store";

const host = vi.hoisted(() => ({
  tasksById: new Map<string, ListTaskLight>(),
  resolutionsById: new Map<string, TaskContextResult>(),
  localHomedTaskIds: new Set<string>(),
}));

vi.mock(
  "@/hooks/epic/use-epic-get-task-contexts-query",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/hooks/epic/use-epic-get-task-contexts-query")
    >()),
    useEpicGetTaskContexts: () => host,
  }),
);
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => Promise.resolve(),
  useRouterState: () => "/",
}));
vi.mock("@/components/epics/use-history-open-item", () => ({
  useHistoryOpenItem: () => () => undefined,
}));

const DONE = customLabel("done-label", "Done", ACCOUNT_ID);
const THEIRS = customLabel("theirs", "Done", "someone-else");

function answeredTask(id: string, title: string): ListTaskLight {
  return {
    epic: {
      light: {
        id,
        title,
        initialUserPrompt: "",
        ticketCount: 0,
        specCount: 0,
        storyCount: 0,
        reviewCount: 0,
        status: "draft",
        createdAt: 0,
        updatedAt: 0,
        createdBy: "user-a",
        version: "1.0.0",
      },
      permission: null,
      repos: [],
      workspaces: [],
      roomInfo: null,
    },
    pinned: false,
  };
}

/** A project holding `titles`, each task's id being its title. */
function file(titles: ReadonlyArray<string>) {
  const project = projectFixture({
    tasks: titles.map((title, index) => ({
      taskId: title,
      title,
      addedAt: titles.length - index,
      startedByMainChat: false,
    })),
  });
  useProjectsStore.setState({ projects: [project] });
  for (const title of titles) {
    host.tasksById.set(title, answeredTask(title, title));
  }
  return project;
}

function account(doneTaskIds: ReadonlyArray<string>): OrganizationAccount {
  return createOrganizationAccount({
    catalog: [DONE],
    taskLabels: Object.fromEntries(
      doneTaskIds.map((taskId) => [taskId, [applied(DONE)]]),
    ),
  });
}

function renderTab(
  organization: OrganizationAccount,
  titles: ReadonlyArray<string>,
  onNewTask: () => void,
): void {
  const project = file(titles);
  render(
    <HostRuntimeTestProvider>
      <organization.Provider>
        <ProjectTasksTab project={project} onNewTask={onNewTask} />
      </organization.Provider>
    </HostRuntimeTestProvider>,
  );
}

function titlesIn(list: string): ReadonlyArray<string> {
  const found = screen.queryByRole("list", { name: list });
  if (found === null) return [];
  return within(found)
    .getAllByRole("listitem")
    .map((row) => row.querySelector("span")?.textContent ?? "");
}

function fold(): HTMLElement | null {
  return screen.queryByRole("button", { name: /^Done \d+$|^Done\d+$/ });
}

beforeEach(() => {
  host.tasksById.clear();
  host.resolutionsById.clear();
  host.localHomedTaskIds.clear();
});

afterEach(() => {
  cleanup();
  useProjectsStore.setState({ projects: [] });
});

describe("a project's done tasks", () => {
  it("leave the list for a closed fold with their count", async () => {
    renderTab(account(["b", "c"]), ["a", "b", "c"], () => undefined);

    expect(titlesIn("Tasks")).toEqual(["a"]);
    expect(fold()?.textContent).toBe("Done2");
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("b")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /^Done/ }));

    expect(titlesIn("Done tasks")).toEqual(["b", "c"]);
  });

  it("can be removed from the project from the fold", async () => {
    renderTab(account(["b"]), ["a", "b"], () => undefined);
    await userEvent.click(screen.getByRole("button", { name: /^Done/ }));

    await userEvent.click(
      within(screen.getByRole("list", { name: "Done tasks" })).getByRole(
        "button",
        { name: "Remove from project" },
      ),
    );

    expect(
      useProjectsStore.getState().projects[0].tasks.map((task) => task.taskId),
    ).toEqual(["a"]);
  });

  it("leave a done main chat first in the list, marked done", () => {
    const organization = account(["a", "b"]);
    const project = {
      ...file(["b", "c", "a"]),
      mainChat: {
        taskId: "a",
        chatId: "chat-a",
        hostId: "host-a",
        startedAt: 1,
      },
    };
    render(
      <HostRuntimeTestProvider>
        <organization.Provider>
          <ProjectTasksTab project={project} onNewTask={() => undefined} />
        </organization.Provider>
      </HostRuntimeTestProvider>,
    );

    expect(titlesIn("Tasks")).toEqual(["Main chat", "c"]);
    expect(
      within(screen.getByRole("button", { name: /^Main chat/ })).getByText(
        "Done",
      ),
    ).toBeTruthy();
    expect(fold()?.textContent).toBe("Done1");
  });

  it("draw no fold when there are none", () => {
    renderTab(account([]), ["a"], () => undefined);

    expect(titlesIn("Tasks")).toEqual(["a"]);
    expect(fold()).toBeNull();
  });

  it("leave 'No open tasks' with a New task button when every task is done", async () => {
    const onNewTask = vi.fn();
    renderTab(account(["a"]), ["a"], onNewTask);

    expect(screen.getByText("No open tasks.")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "New task" }));

    expect(onNewTask).toHaveBeenCalledTimes(1);
    expect(fold()?.textContent).toBe("Done1");
  });

  it("do not include another person's Done, an unanswered, unavailable or local task", async () => {
    const organization = createOrganizationAccount({
      catalog: [DONE, THEIRS],
      taskLabels: {
        shared: [applied(THEIRS)],
        gone: [applied(DONE)],
        local: [applied(DONE)],
      },
    });
    host.localHomedTaskIds.add("local");
    host.resolutionsById.set("gone", { status: "confirmed-absent" });
    const project = file(["shared", "gone", "local", "unanswered"]);
    host.tasksById.delete("gone");
    host.tasksById.delete("unanswered");

    render(
      <HostRuntimeTestProvider>
        <organization.Provider>
          <ProjectTasksTab project={project} onNewTask={() => undefined} />
        </organization.Provider>
      </HostRuntimeTestProvider>,
    );

    expect(titlesIn("Tasks")).toEqual([
      "shared",
      "gone",
      "local",
      "unanswered",
    ]);
    expect(fold()).toBeNull();
    await waitFor(() => {
      expect([...organization.state.registered.values()]).toEqual([["shared"]]);
    });
  });
});
