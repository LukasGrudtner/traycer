import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectChip } from "@/components/projects/project-chip";
import { TaskProjectSubmenu } from "@/components/projects/task-project-submenu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { UNTITLED_EPIC_TITLE } from "@/lib/display-title";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { projectsKey } from "@/lib/persist";
import { PROJECT_TASKS_MAX_COUNT } from "@/lib/projects/project-model";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

const TASK = {
  taskId: "task-1",
  title: "Fix login",
  addedAt: 1,
  startedByMainChat: false,
};
const ALPHA = projectFixture({ id: "alpha", name: "Alpha", tasks: [TASK] });
const BETA = projectFixture({ id: "beta", name: "Beta" });
const OLD = projectFixture({ id: "old", name: "Old", archived: true });

function resetStores(): void {
  useProjectsStore.persist.setOptions({ name: projectsKey(null) });
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ page: null, createDialog: null });
  // After the reset, which is itself written.
  window.localStorage.clear();
}

beforeEach(resetStores);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetStores();
});

function filedIn(): string | null {
  return (
    selectTaskProject(useProjectsStore.getState(), TASK.taskId)?.id ?? null
  );
}

describe("a task menu's Project", () => {
  function openProjectMenu(title: string): void {
    render(
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button">Task row</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <TaskProjectSubmenu
            taskId={TASK.taskId}
            title={title}
            dropdown={false}
          />
        </ContextMenuContent>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "Task row" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Project" }));
  }

  function choice(name: string): HTMLElement {
    return screen.getByRole("menuitemradio", { name });
  }

  it("lists the active projects with the task's own ticked, and leaves it there when chosen again", () => {
    useProjectsStore.setState({ projects: [ALPHA, BETA, OLD] });
    const before = useProjectsStore.getState().projects;
    openProjectMenu(TASK.title);

    expect(
      screen
        .getAllByRole("menuitemradio")
        .map((item) => [item.textContent, item.getAttribute("aria-checked")]),
    ).toEqual([
      ["Alpha", "true"],
      ["Beta", "false"],
    ]);

    fireEvent.click(choice("Alpha"));

    expect(useProjectsStore.getState().projects).toBe(before);
  });

  it("moves the task to the project chosen", () => {
    useProjectsStore.setState({ projects: [ALPHA, BETA] });
    openProjectMenu(TASK.title);

    fireEvent.click(choice("Beta"));

    expect(
      useProjectsStore
        .getState()
        .projects.map((project) => project.tasks.map((task) => task.taskId)),
    ).toEqual([[], [TASK.taskId]]);
  });

  it("takes a filed task out of its project", () => {
    useProjectsStore.setState({ projects: [ALPHA] });
    openProjectMenu(TASK.title);

    fireEvent.click(
      screen.getByRole("menuitem", { name: "Remove from project" }),
    );

    expect(filedIn()).toBeNull();
  });

  it("asks for a new project to file the task in, and offers no removal for an unfiled one", () => {
    useProjectsStore.setState({ projects: [BETA] });
    openProjectMenu(TASK.title);
    expect(
      screen.queryByRole("menuitem", { name: "Remove from project" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("menuitem", { name: "New project…" }));

    expect(useProjectSurfaceStore.getState().createDialog).toEqual({
      fileTaskId: TASK.taskId,
      fileTaskTitle: TASK.title,
      bindDraftId: null,
    });
  });

  it("files a task not titled yet with no title, not the placeholder its row holds", () => {
    useProjectsStore.setState({ projects: [BETA] });
    openProjectMenu(UNTITLED_EPIC_TITLE);

    fireEvent.click(choice("Beta"));

    expect(useProjectsStore.getState().projects[0].tasks[0].title).toBe("");
  });

  it.each([
    { project: ALPHA, tab: "tasks" },
    { project: { ...ALPHA, archived: true }, tab: "settings" },
  ])("opens a filed task's project on its $tab", ({ project, tab }) => {
    useProjectsStore.setState({ projects: [project] });
    openProjectMenu(TASK.title);

    fireEvent.click(screen.getByRole("menuitem", { name: "Open project" }));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab,
      noteId: null,
    });
  });

  it("says a project is full, and leaves the task unfiled", () => {
    const toastError = vi.spyOn(toast, "error").mockImplementation(() => "");
    const full = projectFixture({
      id: "beta",
      name: "Beta",
      tasks: Array.from({ length: PROJECT_TASKS_MAX_COUNT }, (_, index) => ({
        taskId: `other-${index}`,
        title: "",
        addedAt: 1,
        startedByMainChat: false,
      })),
    });
    useProjectsStore.setState({ projects: [full] });
    openProjectMenu(TASK.title);

    fireEvent.click(choice("Beta"));

    expect(toastError).toHaveBeenCalledExactlyOnceWith(
      "This project is full. Remove a task from it first.",
    );
    expect(filedIn()).toBeNull();
  });

  it("does not call a project full when storage refuses the filing", () => {
    useProjectsStore.setState({ projects: [BETA] });
    const toastError = vi.spyOn(toast, "error").mockImplementation(() => "");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    openProjectMenu(TASK.title);

    fireEvent.click(choice("Beta"));

    // The store's own toast, and no other.
    expect(toastError.mock.calls.map((call) => call[0])).toEqual([
      "Couldn't save your project changes.",
    ]);
    expect(filedIn()).toBeNull();
  });

  it("files the task from a dropdown menu too", () => {
    useProjectsStore.setState({ projects: [BETA] });
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <TaskProjectSubmenu
            taskId={TASK.taskId}
            title={TASK.title}
            dropdown
          />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Project" }));

    fireEvent.click(choice("Beta"));

    expect(filedIn()).toBe("beta");
  });
});

describe("a task's project chip", () => {
  function renderChip(inert: boolean): HTMLElement {
    return render(
      <ProjectChip
        taskId={TASK.taskId}
        inert={inert}
        tabStop
        className="max-w-full"
      />,
    ).container;
  }

  it("draws nothing for a task in no project", () => {
    useProjectsStore.setState({ projects: [BETA] });

    expect(renderChip(false).childElementCount).toBe(0);
  });

  it("names the task's project and opens its tasks when pressed", () => {
    useProjectsStore.setState({ projects: [ALPHA] });
    renderChip(false);
    const chip = screen.getByRole("button", { name: "Alpha" });
    expect(chip.hasAttribute("data-archived")).toBe(false);

    fireEvent.click(chip);

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab: "tasks",
      noteId: null,
    });
  });

  it("mutes an archived project's chip", () => {
    useProjectsStore.setState({ projects: [{ ...ALPHA, archived: true }] });
    renderChip(false);

    expect(
      screen
        .getByRole("button", { name: "Alpha" })
        .hasAttribute("data-archived"),
    ).toBe(true);
  });

  it("is not a button where it is inert", () => {
    useProjectsStore.setState({ projects: [ALPHA] });
    const container = renderChip(true);

    expect(container.textContent).toBe("Alpha");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
