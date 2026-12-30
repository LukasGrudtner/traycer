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
import { userEvent, type UserEvent } from "@testing-library/user-event";
import {
  ProjectsRailTile,
  ProjectsSection,
} from "@/components/layout/tabs/side-strip/projects-section";
import { persistKey, STORE_KEYS } from "@/lib/persist";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { Project } from "@/lib/projects/project-model";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { tabItemId } from "@/stores/tabs/layout";
import { useTabsStore } from "@/stores/tabs/store";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";

const ALPHA = projectFixture({
  id: "alpha",
  name: "Alpha",
  tasks: [
    { taskId: "task-1", title: "One", addedAt: 1, startedByMainChat: false },
    { taskId: "task-2", title: "Two", addedAt: 1, startedByMainChat: false },
    {
      taskId: "task-closed",
      title: "Closed",
      addedAt: 1,
      startedByMainChat: false,
    },
  ],
});
const BRAVO = projectFixture({ id: "bravo", name: "Bravo" });
const CHARLIE = projectFixture({ id: "charlie", name: "Charlie" });
const SHELVED = projectFixture({
  id: "shelved",
  name: "Shelved",
  archived: true,
});

function seed(projects: readonly Project[]): void {
  useProjectsStore.setState({ projects });
}

function storedIds(): readonly string[] {
  return useProjectsStore.getState().projects.map((project) => project.id);
}

function section(): HTMLElement {
  return screen.getByRole("region", { name: "Projects" });
}

function rowTexts(): ReadonlyArray<string | null> {
  return within(section())
    .queryAllByRole("listitem")
    .map((row) => row.textContent);
}

/** The row's own button, whose name starts with the project's. */
function rowButton(name: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${name}`) });
}

function openMenu(name: string): void {
  fireEvent.contextMenu(rowButton(name));
}

function chooseFromMenu(item: string): void {
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

/** Picks "New project…" from the menu of the "+" button in `container`. */
async function pickNewProject(
  user: UserEvent,
  container: HTMLElement,
): Promise<void> {
  await user.click(
    within(container).getByRole("button", { name: "New project" }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: "New project…" }),
  );
}

/** The section under a router, for what navigates. */
function renderSection(): RouterHistory {
  const queryClient = new QueryClient();
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <ProjectsSection />
      </QueryClientProvider>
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
  return history;
}

function resetStores(): void {
  __resetTabNavigationControllerForTesting();
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({
    page: null,
    createDialog: null,
    newTaskRequest: null,
    deleteDialog: null,
  });
  useSideTabStripStore.setState({ projectsFolded: false });
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  useTabsStore.setState(useTabsStore.getInitialState(), true);
  window.localStorage.clear();
}

/** A new task, in the tab on screen. */
function openDraft(): string {
  const id = useLandingDraftStore.getState().createDraft(null);
  const ref = { kind: "draft", id } as const;
  useTabsStore.setState({
    items: [{ kind: "tab", id: tabItemId(ref), ref }],
    activeItemId: tabItemId(ref),
    stripOrder: [ref],
  });
  return id;
}

beforeEach(resetStores);
useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetStores();
});

describe("the strip's Projects section", () => {
  it("lists the active projects only, in store order", () => {
    seed([CHARLIE, SHELVED, ALPHA, BRAVO]);
    render(<ProjectsSection />);

    expect(rowTexts()).toEqual(["Charlie", "Alpha", "Bravo"]);
  });

  it("shows only the heading and New project with no projects", () => {
    render(<ProjectsSection />);

    expect(
      within(section()).getByRole("button", { name: "Projects" }),
    ).toBeTruthy();
    expect(
      within(section()).getByRole("button", { name: "New project" }),
    ).toBeTruthy();
    expect(within(section()).queryByRole("list")).toBeNull();
    expect(within(section()).getAllByRole("button")).toHaveLength(2);
  });

  it("counts the filed tasks that are open as tabs, and drops the count at zero", () => {
    seed([ALPHA, BRAVO]);
    const canvas = useEpicCanvasStore.getState();
    const first = canvas.openEpicTab("task-1", "One");
    const second = canvas.openEpicTab("task-2", "Two");
    canvas.openEpicTab("task-unfiled", "Unfiled");
    render(<ProjectsSection />);

    expect(rowTexts()).toEqual(["Alpha2 open", "Bravo"]);

    act(() => {
      useEpicCanvasStore.getState().closeTab(first);
    });
    expect(rowTexts()).toEqual(["Alpha1 open", "Bravo"]);

    act(() => {
      useEpicCanvasStore.getState().closeTab(second);
    });
    expect(rowTexts()).toEqual(["Alpha", "Bravo"]);
  });

  it("asks for the create dialog, with no task to file, from New project", async () => {
    const user = userEvent.setup();
    render(<ProjectsSection />);

    await pickNewProject(user, section());

    expect(useProjectSurfaceStore.getState().createDialog).toEqual({
      fileTaskId: null,
      fileTaskTitle: null,
      bindDraftId: null,
    });
  });

  it("opens the project's tasks from its row", () => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    fireEvent.click(rowButton("Alpha"));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab: "tasks",
      noteId: null,
    });
  });

  it("requests a new task from the row's button, without opening the project", () => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    fireEvent.click(screen.getByRole("button", { name: "New task in Alpha" }));

    const request = useProjectSurfaceStore.getState().newTaskRequest;
    expect(request?.projectId).toBe("alpha");
    expect(request?.requestId.length).toBeGreaterThan(0);
    expect(useProjectSurfaceStore.getState().page).toBeNull();
  });

  it("puts the new task on screen in the project, and starts another once it is in one", () => {
    seed([ALPHA, BRAVO]);
    const draftId = openDraft();
    render(<ProjectsSection />);
    const projectId = (): string | null =>
      landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
        ?.projectId ?? null;

    fireEvent.click(
      screen.getByRole("button", { name: "Add this task to Alpha" }),
    );

    expect(projectId()).toBe("alpha");
    expect(useProjectSurfaceStore.getState().newTaskRequest).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "New task in Bravo" }));

    expect(projectId()).toBe("alpha");
    expect(useProjectSurfaceStore.getState().newTaskRequest?.projectId).toBe(
      "bravo",
    );
  });

  it("starts a new task while an unfiled one is open in a tab that is not on screen", () => {
    seed([ALPHA]);
    openDraft();
    useTabsStore.setState({ activeItemId: null });
    render(<ProjectsSection />);

    fireEvent.click(screen.getByRole("button", { name: "New task in Alpha" }));

    expect(useProjectSurfaceStore.getState().newTaskRequest?.projectId).toBe(
      "alpha",
    );
  });

  it.each([
    { item: "Open", tab: "tasks" },
    { item: "Edit", tab: "settings" },
  ])("opens the project's $tab from the menu's $item", ({ item, tab }) => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    openMenu("Alpha");
    chooseFromMenu(item);

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab,
      noteId: null,
    });
  });

  it.each([
    { item: "Open", tab: "tasks" },
    { item: "Edit", tab: "settings" },
  ])("opens the project's $tab from the menu's $item", ({ item, tab }) => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    openMenu("Alpha");
    chooseFromMenu(item);

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab,
      noteId: null,
    });
  });

  it("requests a new task from the menu", () => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    openMenu("Alpha");
    chooseFromMenu("New task");

    const request = useProjectSurfaceStore.getState().newTaskRequest;
    expect(request?.projectId).toBe("alpha");
    expect(request?.requestId.length).toBeGreaterThan(0);
  });

  it("archives from the menu, which takes the row out and keeps the project", () => {
    seed([ALPHA, BRAVO]);
    render(<ProjectsSection />);

    openMenu("Alpha");
    chooseFromMenu("Archive");

    expect(rowTexts()).toEqual(["Bravo"]);
    expect(
      screen
        .getByRole("button", { name: "Archived" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(storedIds()).toEqual(["alpha", "bravo"]);
    expect(useProjectsStore.getState().projects[0].archived).toBe(true);
  });

  it("asks for the delete confirmation from the menu, and deletes nothing itself", () => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    openMenu("Alpha");
    chooseFromMenu("Delete");

    expect(useProjectSurfaceStore.getState().deleteDialog).toEqual({
      projectId: "alpha",
    });
    expect(storedIds()).toEqual(["alpha"]);
  });

  it.each([
    { name: "the menu key", key: "ContextMenu", shiftKey: false },
    { name: "Shift+F10", key: "F10", shiftKey: true },
  ])("opens the row's menu with $name", ({ key, shiftKey }) => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    fireEvent.keyDown(rowButton("Alpha"), { key, shiftKey });

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Open", "New task", "Edit", "Archive", "Delete"]);
  });

  it("folds to its heading and persists the fold", async () => {
    seed([ALPHA]);
    render(<ProjectsSection />);
    const fold = screen.getByRole("button", { name: "Projects" });
    expect(fold.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(fold);

    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(rowTexts()).toEqual([]);
    expect(screen.getByRole("button", { name: "New project" })).toBeTruthy();

    // A restart: memory starts unfolded and the stored record folds it again.
    const key = persistKey(STORE_KEYS.sideTabStrip);
    const stored = window.localStorage.getItem(key);
    if (stored === null) throw new Error("the fold was not stored");
    act(() => {
      useSideTabStripStore.setState({ projectsFolded: false });
    });
    window.localStorage.setItem(key, stored);
    await act(async () => {
      await useSideTabStripStore.persist.rehydrate();
    });

    expect(useSideTabStripStore.getState().projectsFolded).toBe(true);
    expect(rowTexts()).toEqual([]);
  });
});

describe("a project menu's Open main chat", () => {
  it("is not offered while the project has no main chat", () => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    openMenu("Alpha");

    expect(screen.getByRole("menuitem", { name: "Open" })).toBeTruthy();
    expect(
      screen.queryByRole("menuitem", { name: "Open main chat" }),
    ).toBeNull();
  });

  it("opens the main chat's task, closing the project page", async () => {
    seed([
      {
        ...ALPHA,
        mainChat: {
          taskId: "task-1",
          chatId: "chat-main",
          hostId: "host-a",
          startedAt: 1,
        },
      },
    ]);
    useProjectSurfaceStore.getState().openProjectPage("alpha", "tasks");
    const history = renderSection();
    await screen.findByRole("region", { name: "Projects" });

    openMenu("Alpha");
    chooseFromMenu("Open main chat");

    await waitFor(() => {
      expect(history.location.pathname).toMatch(/^\/epics\/task-1\//);
    });
    expect(history.location.search).toContain("chat-main");
    expect(useProjectSurfaceStore.getState().page).toBeNull();
  });
});

describe("the collapsed rail's Projects", () => {
  function openRail(): HTMLElement {
    render(<ProjectsRailTile />);
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    return screen.getByTestId("side-strip-projects-popover");
  }

  async function expectRailClosed(): Promise<void> {
    await waitFor(() => {
      expect(screen.queryByTestId("side-strip-projects-popover")).toBeNull();
    });
  }

  it("lists the same active projects in its popover, and a row opens one and closes it", async () => {
    seed([BRAVO, SHELVED, ALPHA]);
    const popover = openRail();
    expect(
      within(popover)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["Bravo", "Alpha"]);

    fireEvent.click(rowButton("Alpha"));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab: "tasks",
      noteId: null,
    });
    await expectRailClosed();
  });

  it("asks for the create dialog from its popover and closes it", async () => {
    const user = userEvent.setup();
    const popover = openRail();

    await pickNewProject(user, popover);

    expect(useProjectSurfaceStore.getState().createDialog).toEqual({
      fileTaskId: null,
      fileTaskTitle: null,
      bindDraftId: null,
    });
    await expectRailClosed();
  });

  it("asks for the delete confirmation from a row's menu and closes the popover", async () => {
    seed([ALPHA]);
    openRail();

    openMenu("Alpha");
    chooseFromMenu("Delete");

    expect(useProjectSurfaceStore.getState().deleteDialog).toEqual({
      projectId: "alpha",
    });
    await expectRailClosed();
  });

  it("holds the archived projects under a closed fold, and a row opens settings and closes it", async () => {
    seed([ALPHA, SHELVED]);
    const popover = openRail();
    const fold = within(popover).getByRole("button", { name: "Archived" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(
      within(popover).queryByRole("button", { name: "Shelved" }),
    ).toBeNull();

    fireEvent.click(fold);
    fireEvent.click(within(popover).getByRole("button", { name: "Shelved" }));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "shelved",
      tab: "settings",
      noteId: null,
    });
    await expectRailClosed();
  });
});

describe("the archived projects", () => {
  function archivedFold(): HTMLElement {
    return screen.getByRole("button", { name: "Archived" });
  }

  function openArchived(): void {
    render(<ProjectsSection />);
    fireEvent.click(archivedFold());
  }

  it("has no fold while nothing is archived", () => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    expect(screen.queryByRole("button", { name: "Archived" })).toBeNull();
  });

  it("is closed by default and lists only the archived ones once opened", () => {
    seed([ALPHA, SHELVED]);
    render(<ProjectsSection />);
    expect(archivedFold().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Shelved" })).toBeNull();

    fireEvent.click(archivedFold());

    expect(archivedFold().getAttribute("aria-expanded")).toBe("true");
    expect(rowTexts()).toEqual(["Alpha", "Shelved"]);
    expect(
      within(
        screen.getByTestId("side-strip-archived-project-shelved"),
      ).getByRole("button", { name: "Shelved" }),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("side-strip-archived-project-alpha"),
    ).toBeNull();
  });

  it("opens an archived project's settings from its row", () => {
    seed([SHELVED]);
    openArchived();

    fireEvent.click(screen.getByRole("button", { name: "Shelved" }));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "shelved",
      tab: "settings",
      noteId: null,
    });
  });

  it.each([
    { name: "a right click", key: null, shiftKey: false },
    { name: "the menu key", key: "ContextMenu", shiftKey: false },
    { name: "Shift+F10", key: "F10", shiftKey: true },
  ])("offers Open, Restore and Delete on $name", ({ key, shiftKey }) => {
    seed([SHELVED]);
    openArchived();
    const row = screen.getByRole("button", { name: "Shelved" });

    if (key === null) {
      fireEvent.contextMenu(row);
    } else {
      fireEvent.keyDown(row, { key, shiftKey });
    }

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Open", "Restore", "Delete"]);
  });

  it("opens settings from the menu's Open", () => {
    seed([SHELVED]);
    openArchived();

    openMenu("Shelved");
    chooseFromMenu("Open");

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "shelved",
      tab: "settings",
      noteId: null,
    });
  });

  it("moves a restored project back among the active ones and drops the empty fold", () => {
    seed([ALPHA, SHELVED]);
    openArchived();

    openMenu("Shelved");
    chooseFromMenu("Restore");

    expect(useProjectsStore.getState().projects[1].archived).toBe(false);
    expect(rowTexts()).toEqual(["Alpha", "Shelved"]);
    expect(screen.getByTestId("side-strip-project-shelved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Archived" })).toBeNull();
  });

  it("asks for the delete confirmation from an archived row", () => {
    seed([SHELVED]);
    openArchived();

    openMenu("Shelved");
    chooseFromMenu("Delete");

    expect(useProjectSurfaceStore.getState().deleteDialog).toEqual({
      projectId: "shelved",
    });
    expect(storedIds()).toEqual(["shelved"]);
  });

  it("takes the last active project under the fold when it is archived", () => {
    seed([ALPHA]);
    render(<ProjectsSection />);

    openMenu("Alpha");
    chooseFromMenu("Archive");

    expect(rowTexts()).toEqual([]);
    fireEvent.click(archivedFold());
    expect(
      screen.getByTestId("side-strip-archived-project-alpha"),
    ).toBeTruthy();
  });
});

// Last in the file: a finished drag swallows the clicks that closely follow it.
describe("reordering the Projects rows", () => {
  const ROW_PITCH = 40;

  /** jsdom lays nothing out: give each row a place down its list. */
  function stubRowGeometry(): void {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function measure(this: HTMLElement): DOMRect {
        const list = this.parentElement;
        if (this.tagName !== "LI" || list === null) return new DOMRect();
        const index = Array.from(list.children).indexOf(this);
        return new DOMRect(0, index * ROW_PITCH, 200, 32);
      },
    );
  }

  async function drag(from: HTMLElement, distance: number): Promise<void> {
    const pointer = { pointerId: 1, isPrimary: true, clientX: 10 };
    await act(() => {
      fireEvent.pointerDown(from, { ...pointer, button: 0, clientY: 10 });
      return Promise.resolve();
    });
    await act(() => {
      fireEvent.pointerMove(document, { ...pointer, clientY: 20 });
      return Promise.resolve();
    });
    await act(() => {
      fireEvent.pointerMove(document, { ...pointer, clientY: 10 + distance });
      return Promise.resolve();
    });
    await act(() => {
      fireEvent.pointerUp(document, { ...pointer, clientY: 10 + distance });
      return Promise.resolve();
    });
  }

  it("writes the dragged order to the store, archived projects aside", async () => {
    stubRowGeometry();
    seed([ALPHA, BRAVO, CHARLIE, SHELVED]);
    render(<ProjectsSection />);

    await drag(rowButton("Alpha"), 2 * ROW_PITCH);

    await waitFor(() => {
      expect(rowTexts()).toEqual(["Bravo", "Charlie", "Alpha"]);
    });
    expect(storedIds()).toContain("shelved");
    expect(useProjectSurfaceStore.getState().page).toBeNull();
  });
});
