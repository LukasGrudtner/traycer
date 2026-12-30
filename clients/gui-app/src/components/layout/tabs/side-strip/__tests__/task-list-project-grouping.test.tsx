import { StrictMode, type ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostNotificationsIndicatorState } from "@traycer/protocol/host/notifications/contracts";
import { TestRouterProvider } from "@/__tests__/with-test-router";
import { NotificationConsumptionContext } from "@/components/notifications/notification-consumption-context";
import { NotificationIndicatorsProvider } from "@/components/notifications/notification-indicators-provider";
import { NotificationFeedModeContext } from "@/lib/notifications/notification-feed-mode-context";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  __resetAgentActivityStoreForTests,
  __setAgentActivityStateForTests,
} from "@/stores/agent-activity-store";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import { useTaskReviewsStore } from "@/stores/layout/task-reviews-store";
import { useCloudNotificationsStore } from "@/stores/notifications/cloud-notifications-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useTabVisualOrderStore } from "@/stores/tabs/tab-visual-order-store";
import { StripSectionsScope } from "../strip-sections-scope";
import { TaskList } from "../task-list";

import { cloudRow } from "./strip-sections-fixture";
import {
  controller,
  epicTab,
  mine,
  openItems,
  openTabs,
  resetWorld,
  splitOf,
  world,
} from "./task-list-sections-world";

/** What Group by Project adds to the drawn list: finished marks and folds. */

const queryClient = new QueryClient();
const markAsRead = vi.hoisted(() => vi.fn());
const consume = vi.fn();

// The real actions need the host runtime.
vi.mock("@/stores/notifications/merged-notifications", async (load) => ({
  ...(await load<object>()),
  useMergedNotificationsActions: () => ({ markAsRead }),
}));
// The list asks which computer a new task starts on; the real hook needs the
// runner host and readiness providers.
vi.mock("@/hooks/host/use-new-bot-host", async () =>
  (
    await import("@/hooks/host/__tests__/new-task-host-seams")
  ).newBotHostModule(),
);
vi.mock("@/hooks/epics/use-cloud-epic-tasks-query", () => ({
  useCloudEpicTasksQuery: () => ({
    tasks: world.tasks,
    currentUserId: world.viewerId,
    hostId: null,
  }),
}));
vi.mock("@/hooks/epic/use-epic-list-pinned-query", () => ({
  useEpicListPinned: () => ({ data: undefined }),
  useEpicListPinnedPeerId: () => null,
}));
vi.mock("@/hooks/epic/use-epic-reorder-pinned-mutation", () => ({
  useEpicReorderPinned: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock(
  "@/hooks/epic/use-epic-set-pinned-mutation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/hooks/epic/use-epic-set-pinned-mutation")
    >()),
    useEpicSetPinned: () => ({ mutate: vi.fn() }),
  }),
);
vi.mock("@/lib/host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/host")>()),
  useHostClient: () => ({ getActiveHostId: () => null }),
}));
// The task hover card reads its host's client through this module. The real
// `@/lib/host` index imports it too, so whether it sees the mock above depends
// on which module loads `@/lib/host` first; mocking it directly does not.
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => null,
}));
vi.mock("@/stores/tabs/use-header-tabs", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/stores/tabs/use-header-tabs")>();
  return { ...actual, useHeaderStripItems: () => world.items };
});
vi.mock("../use-task-list-environments", () => ({
  useTaskListEnvironments: () => world.environments,
  useTaskListEnvironmentsRead: () => ({
    environments: world.environments,
    answered: true,
  }),
}));
vi.mock("../host-local-tasks-probe", () => ({
  HostLocalTasksProbes: () => null,
}));
vi.mock("@/hooks/host/use-host-directory-entry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostDirectoryEntry: (hostId: string | null) =>
    hostId === null ? null : (world.entries.get(hostId) ?? null),
}));
vi.mock("@/hooks/auth/use-host-ownership", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostOwnership: (hostId: string | null, enabled: boolean) => {
    const owner =
      enabled && hostId !== null ? world.ownership.get(hostId) : undefined;
    return { data: owner === undefined ? undefined : { owner } };
  },
}));
vi.mock("@/hooks/host/use-host-lease", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostLease: () => null,
}));

const NO_FLAGS: HostNotificationsIndicatorState = {
  pendingApproval: false,
  pendingInterview: false,
  pendingFork: false,
  unreadFailure: false,
  unreadDone: false,
  unreadCount: 0,
  unreadWorthReading: false,
};
const UNREAD_DONE = { ...NO_FLAGS, unreadDone: true };
const UNREAD_FAILURE = { ...NO_FLAGS, unreadFailure: true };

/** What the strip's indicators say of each task. */
let lit: Record<string, HostNotificationsIndicatorState> = {};

/** Whether the strip draws its task list, which a collapsed one does not. */
let listDrawn = true;

function Mount(): ReactNode {
  return (
    <TestRouterProvider>
      <QueryClientProvider client={queryClient}>
        <NotificationFeedModeContext.Provider value="cloud">
          <NotificationConsumptionContext.Provider value={consume}>
            <NotificationIndicatorsProvider
              indicators={{ epics: lit, chats: {} }}
            >
              <StrictMode>
                <StripSectionsScope controller={controller()}>
                  {listDrawn ? (
                    <TaskList controller={controller()} edge="left" />
                  ) : null}
                </StripSectionsScope>
              </StrictMode>
            </NotificationIndicatorsProvider>
          </NotificationConsumptionContext.Provider>
        </NotificationFeedModeContext.Provider>
      </QueryClientProvider>
    </TestRouterProvider>
  );
}

async function renderList(): Promise<() => void> {
  const view = render(<Mount />);
  await screen.findByRole("tablist", { name: "Open tabs" });
  return () => view.rerender(<Mount />);
}

/** Every indicator goes out, as opening the tasks does. */
function readAll(redraw: () => void): void {
  lit = {};
  act(() => {
    useCloudNotificationsStore.getState().reset();
  });
  redraw();
}

function row(epicId: string): HTMLElement {
  return screen.getByTestId(`tab-epic-${epicId}`);
}

function finishedMark(epicId: string): HTMLElement | null {
  return within(row(epicId)).queryByTestId("task-row-finished");
}

function chooseFromMenu(epicId: string, item: string): void {
  fireEvent.contextMenu(row(epicId));
  fireEvent.click(screen.getByTestId(`${item}-epic-${epicId}`));
}

function fileProject(id: string, taskIds: readonly string[]): void {
  useProjectsStore.setState((state) => ({
    projects: [
      ...state.projects,
      projectFixture({
        id,
        name: id,
        tasks: taskIds.map((taskId) => ({
          taskId,
          title: taskId,
          addedAt: 1,
          startedByMainChat: false,
        })),
      }),
    ],
  }));
}

function openTasks(ids: readonly string[], active: string | null): void {
  openTabs(ids.map(epicTab), ids.map(mine), active);
}

beforeEach(() => {
  resetWorld();
  lit = {};
  listDrawn = true;
  useProjectsStore.setState({ projects: [] });
  useTaskReviewsStore.setState({ reviews: {} });
  useCloudNotificationsStore.getState().reset();
  useSideTabStripStore.setState({
    groupBy: "project",
    foldedProjectIds: [],
    noProjectFolded: false,
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  markAsRead.mockReset();
  consume.mockReset();
  useProjectsStore.setState({ projects: [] });
  useTaskReviewsStore.setState({ reviews: {} });
  useCloudNotificationsStore.getState().reset();
  useTabVisualOrderStore.setState({ keys: null });
  __resetAgentActivityStoreForTests();
});

describe("a finished task under Group by Project", () => {
  it("says Finished, green while unread and muted once opened", async () => {
    openTasks(["a"], null);
    lit = { a: UNREAD_DONE };
    const redraw = await renderList();
    expect(finishedMark("a")?.textContent).toBe("Finished");
    expect(finishedMark("a")?.className).toContain("text-success-foreground");

    readAll(redraw);

    expect(finishedMark("a")?.className).toContain("text-muted-foreground");
  });

  it("is recorded by a strip that draws no task list", async () => {
    listDrawn = false;
    openTasks(["a"], null);
    lit = { a: UNREAD_DONE };

    render(<Mount />);

    await waitFor(() => {
      expect(useTaskReviewsStore.getState().reviews).toEqual({
        a: { outcome: "done", at: null, reviewed: false },
      });
    });
    expect(screen.queryByRole("tablist", { name: "Open tabs" })).toBeNull();
  });

  it("keeps no mark under another grouping", async () => {
    useSideTabStripStore.setState({ groupBy: "kind" });
    openTasks(["a"], null);
    lit = { a: UNREAD_DONE };
    await renderList();

    expect(finishedMark("a")).toBeNull();
    expect(useTaskReviewsStore.getState().reviews).toEqual({});
    fireEvent.contextMenu(row("a"));
    expect(screen.queryByTestId("tab-mark-reviewed-epic-a")).toBeNull();
  });

  it("drops the mark while the task has a live agent", async () => {
    openTasks(["a"], null);
    useTaskReviewsStore.setState({
      reviews: { a: { outcome: "done", at: 1, reviewed: false } },
    });
    await renderList();
    expect(finishedMark("a")).not.toBeNull();

    act(() => {
      __setAgentActivityStateForTests(
        { a: { working: ["agent"], turn: ["agent"] } },
        "local",
        "connected",
      );
    });

    expect(finishedMark("a")).toBeNull();
    expect(useTaskReviewsStore.getState().reviews).toEqual({});
  });

  it("is cleared by Mark reviewed, which marks its unread finish read", async () => {
    openTasks(["a"], null);
    lit = { a: UNREAD_DONE };
    act(() => {
      useCloudNotificationsStore.getState().applySnapshot({
        rows: [
          cloudRow({
            entryId: "finish",
            at: 5_000,
            epicId: "a",
            entry: { kind: "agent.stopped", failed: false },
          }),
        ],
        summary: { totalCount: 1, unreadCount: 1, attentionCount: 0 },
        version: 1,
      });
    });
    const redraw = await renderList();
    fireEvent.contextMenu(row("a"));
    // One finished task offers no "all".
    expect(screen.queryByTestId("tab-mark-all-reviewed-epic-a")).toBeNull();

    fireEvent.click(screen.getByTestId("tab-mark-reviewed-epic-a"));
    // Its indicator goes out once the finish is read.
    readAll(redraw);

    expect(finishedMark("a")).toBeNull();
    expect(useTaskReviewsStore.getState().reviews.a).toEqual({
      outcome: "done",
      at: 5_000,
      reviewed: true,
    });
    expect(markAsRead).toHaveBeenCalledTimes(1);
    expect(markAsRead.mock.calls[0]?.[0]).toMatchObject({
      readAt: null,
      severity: "done",
    });
  });

  it("is cleared on every finished task by Mark all, which consumes finishes known from the indicator alone", async () => {
    openTasks(["a", "b"], null);
    useTaskReviewsStore.setState({
      reviews: {
        a: { outcome: "done", at: 1, reviewed: false },
        b: { outcome: "done", at: 2, reviewed: false },
      },
    });
    await renderList();

    chooseFromMenu("a", "tab-mark-all-reviewed");

    expect(finishedMark("a")).toBeNull();
    expect(finishedMark("b")).toBeNull();
    expect(consume.mock.calls).toEqual([
      [{ originHostId: null, entity: { epicId: "a" } }],
      [{ originHostId: null, entity: { epicId: "b" } }],
    ]);
  });

  it("keeps a failure's Failed once opened", async () => {
    openTasks(["a"], null);
    lit = { a: UNREAD_FAILURE };
    const redraw = await renderList();

    readAll(redraw);

    expect(within(row("a")).getByText("Failed")).toBeTruthy();
  });

  it("gives a split pair a Finished line once its unread finish is opened", async () => {
    openItems(
      [splitOf(epicTab("a"), epicTab("b"))],
      [mine("a"), mine("b")],
      null,
    );
    lit = { a: UNREAD_DONE };
    const redraw = await renderList();

    readAll(redraw);

    expect(
      within(screen.getByRole("tablist", { name: "Open tabs" })).getByText(
        "Finished",
        { selector: "span:not([data-testid])" },
      ),
    ).toBeTruthy();
  });
});

describe("a project's fold", () => {
  function toggle(key: string): HTMLElement {
    const button = document.querySelector<HTMLElement>(
      `[data-section-fold="${key}"]`,
    );
    if (button === null) throw new Error(`no section ${key}`);
    return button;
  }

  it("opens for the tab switched to, which marks it current, and stays folded when the person folds it", async () => {
    fileProject("p", ["a"]);
    fileProject("q", ["b"]);
    useSideTabStripStore.setState({
      foldedProjectIds: ["p", "q"],
    });
    openTasks(["a", "b"], "a");
    await renderList();

    expect(toggle("project:p").getAttribute("aria-expanded")).toBe("true");
    expect(toggle("project:p").getAttribute("aria-current")).toBe("true");
    expect(toggle("project:q").getAttribute("aria-expanded")).toBe("false");
    expect(toggle("project:q").hasAttribute("aria-current")).toBe(false);

    fireEvent.click(toggle("project:p"));

    expect(toggle("project:p").getAttribute("aria-expanded")).toBe("false");
    expect(useSideTabStripStore.getState().foldedProjectIds).toEqual([
      "q",
      "p",
    ]);
  });
});
