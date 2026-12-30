/**
 * The main chat's row on the project page's Tasks tab, over the real stores and
 * router. Only the hosts' answer about the tasks is faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  type RouterHistory,
} from "@tanstack/react-router";
import type {
  ListTaskLight,
  TaskContextResult,
} from "@traycer/protocol/host/epic/unary-schemas";
import { ProjectTasksTab } from "@/components/projects/project-tasks-tab";
import { HostRuntimeTestProvider } from "@/lib/host/__tests__/host-runtime-test-provider";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { mountTestSelectionAuthority } from "@/lib/host/test-support/selection-authority-fixture";
import { useSelectionAuthorityStore } from "@/stores/host/selection-authority-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useTabsStore } from "@/stores/tabs/store";

const taskContexts = vi.hoisted(
  (): { resolutions: Map<string, TaskContextResult> } => ({
    resolutions: new Map(),
  }),
);
vi.mock(
  "@/hooks/epic/use-epic-get-task-contexts-query",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/hooks/epic/use-epic-get-task-contexts-query")
    >()),
    useEpicGetTaskContexts: () => ({
      tasksById: new Map<string, ListTaskLight>(),
      resolutionsById: taskContexts.resolutions,
      localHomedTaskIds: new Set<string>(),
    }),
  }),
);

const PROJECT = projectFixture({
  tasks: [
    {
      taskId: "task-main",
      title: "Main",
      addedAt: 1,
      startedByMainChat: false,
    },
    {
      taskId: "task-old",
      title: "Older",
      addedAt: 2,
      startedByMainChat: false,
    },
    {
      taskId: "task-new",
      title: "Newer",
      addedAt: 3,
      startedByMainChat: false,
    },
  ],
  mainChat: {
    taskId: "task-main",
    chatId: "chat-main",
    hostId: "host-a",
    startedAt: 1,
  },
});

function TasksTab() {
  const project = useProjectsStore((state) => selectProject(state, PROJECT.id));
  return project === null ? null : (
    <ProjectTasksTab project={project} onNewTask={() => undefined} />
  );
}

async function renderTab(): Promise<RouterHistory> {
  const queryClient = new QueryClient();
  const rootRoute = createRootRoute({
    component: () => (
      <HostRuntimeTestProvider>
        <QueryClientProvider client={queryClient}>
          <TasksTab />
        </QueryClientProvider>
      </HostRuntimeTestProvider>
    ),
  });
  const history = createMemoryHistory({ initialEntries: ["/"] });
  render(
    <RouterProvider
      router={createRouter({
        routeTree: rootRoute.addChildren(
          ["/", "/epics/$epicId", "/epics/$epicId/$tabId"].map((path) =>
            createRoute({
              getParentRoute: () => rootRoute,
              path,
              component: () => null,
            }),
          ),
        ),
        history,
      })}
    />,
  );
  // The list of tasks, or what stands in for it while there are none.
  await waitFor(() => {
    expect(
      screen.queryByRole("list", { name: "Tasks" }) ??
        screen.queryByText("No tasks in this project yet."),
    ).not.toBeNull();
  });
  return history;
}

function rows(): ReadonlyArray<string | null> {
  return within(screen.getByRole("list", { name: "Tasks" }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);
}

function reset(): void {
  __resetTabNavigationControllerForTesting();
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ page: null });
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  useTabsStore.setState(useTabsStore.getInitialState(), true);
  taskContexts.resolutions = new Map();
  useSelectionAuthorityStore.getState().reset();
}

/** Puts `hostId`, this computer, in charge of serving the app. */
function serveFrom(hostId: string): void {
  mountTestSelectionAuthority({
    hosts: [{ hostId, kind: "local", teamOwned: false, route: "relay" }],
    localHostId: hostId,
    readyComputers: [hostId],
  });
}

beforeEach(() => {
  reset();
  useProjectsStore.setState({ projects: [PROJECT] });
  // The computer the main chat is on.
  serveFrom("host-a");
});

afterEach(() => {
  cleanup();
  reset();
});

describe("the Tasks tab's main chat", () => {
  it("is the first row, once, ahead of newer tasks", async () => {
    await renderTab();

    expect(rows()).toEqual([
      "Main chatRemove from project",
      "NewerRemove from project",
      "OlderRemove from project",
    ]);
  });

  it("opens the chat from its row, closing the project page", async () => {
    useProjectSurfaceStore.getState().openProjectPage(PROJECT.id, "tasks");
    const history = await renderTab();

    fireEvent.click(screen.getByRole("button", { name: "Main chat" }));

    await waitFor(() => {
      expect(history.location.pathname).toMatch(/^\/epics\/task-main\//);
    });
    expect(history.location.search).toContain("chat-main");
    expect(useProjectSurfaceStore.getState().page).toBeNull();
  });

  it("stays openable for a chat on another computer when this one reports its task absent", async () => {
    useSelectionAuthorityStore.getState().reset();
    serveFrom("host-b");
    expect(useSelectionAuthorityStore.getState().effectiveHostId).toBe(
      "host-b",
    );
    taskContexts.resolutions = new Map<string, TaskContextResult>([
      ["task-main", { status: "confirmed-absent" }],
    ]);
    await renderTab();

    expect(screen.getByRole("button", { name: "Main chat" })).toBeTruthy();
    expect(rows()[0]).toBe("Main chatRemove from project");
  });

  it("says when it is no longer available, keeping the link until it is removed from the project", async () => {
    taskContexts.resolutions = new Map<string, TaskContextResult>([
      ["task-main", { status: "confirmed-absent" }],
    ]);
    await renderTab();

    expect(rows()[0]).toBe("Main chatNo longer availableRemove from project");
    expect(screen.queryByRole("button", { name: "Main chat" })).toBeNull();
    expect(useProjectsStore.getState().projects[0].mainChat).toEqual(
      PROJECT.mainChat,
    );

    const first = within(
      screen.getByRole("list", { name: "Tasks" }),
    ).getAllByRole("listitem")[0];
    act(() => {
      fireEvent.click(
        within(first).getByRole("button", { name: "Remove from project" }),
      );
    });

    expect(useProjectsStore.getState().projects[0].mainChat).toBeNull();
    expect(rows()).toEqual([
      "NewerRemove from project",
      "OlderRemove from project",
    ]);
  });

  it.each([
    { state: "with tasks", tasks: PROJECT.tasks },
    { state: "without any", tasks: [] },
  ])("offers to start one on a project $state", async ({ tasks }) => {
    useProjectsStore.setState({
      projects: [{ ...PROJECT, tasks, mainChat: null }],
    });

    await renderTab();

    expect(
      screen.getByRole("button", { name: "Start main chat" }),
    ).toBeTruthy();
  });
});
