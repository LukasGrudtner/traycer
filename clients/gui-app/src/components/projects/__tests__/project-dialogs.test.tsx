import { act, cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskContextResult } from "@traycer/protocol/host/epic/unary-schemas";
import { ProjectDialogHost } from "@/components/projects/project-dialog-host";
import { HostRuntimeTestProvider } from "@/lib/host/__tests__/host-runtime-test-provider";
import type { HistoryListedTask } from "@/lib/history-composition/history-row-peer";
import { poolListedTaskAt16 } from "@/lib/history-composition/test-support/history-wire-fixtures";
import { projectsKey } from "@/lib/persist";
import {
  folderFixtures,
  projectFixture,
} from "@/lib/projects/__tests__/project-fixtures";
import type { Project } from "@/lib/projects/project-model";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import {
  useProjectSurfaceStore,
  type ProjectPageTab,
} from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

const host = vi.hoisted(() => ({
  resolutionsById: new Map<string, TaskContextResult>(),
  tasksById: new Map<string, HistoryListedTask>(),
}));

vi.mock(
  "@/hooks/epic/use-epic-get-task-contexts-query",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/hooks/epic/use-epic-get-task-contexts-query")
    >()),
    useEpicGetTaskContexts: () => ({
      tasksById: host.tasksById,
      resolutionsById: host.resolutionsById,
      localHomedTaskIds: new Set<string>(),
    }),
  }),
);

// The one hook of the Repositories tab that throws without a host runtime. The
// folder actions take a `null` client.
vi.mock("@/lib/host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/host")>()),
  useHostClient: () => null,
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => Promise.resolve(),
  useRouterState: (options: {
    readonly select: (state: {
      readonly location: { readonly pathname: string };
    }) => string;
  }) => options.select({ location: { pathname: "/" } }),
}));

const NOTE_PROJECT = projectFixture({
  instructions: "Keep it short.",
  notes: [
    {
      id: "note-a",
      title: "Release checklist",
      body: "Old body",
      includeInNewTasks: true,
      updatedAt: 1,
      source: null,
    },
  ],
});

function renderHost(): void {
  render(
    <HostRuntimeTestProvider>
      <QueryClientProvider client={new QueryClient()}>
        <ProjectDialogHost />
      </QueryClientProvider>
    </HostRuntimeTestProvider>,
  );
}

function openPage(project: Project, tab: ProjectPageTab): void {
  useProjectsStore.setState({ projects: [project] });
  useProjectSurfaceStore.getState().openProjectPage(project.id, tab);
  renderHost();
}

function storedProject(): Project {
  const project = selectProject(useProjectsStore.getState(), "project-a");
  if (project === null) throw new Error("project-a is not stored");
  return project;
}

function textbox(name: string): HTMLInputElement | HTMLTextAreaElement {
  const element = screen.getByRole("textbox", { name });
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
  ) {
    return element;
  }
  throw new Error(`${name} is not a text field`);
}

function button(name: string): HTMLButtonElement {
  const element = screen.getByRole("button", { name });
  if (element instanceof HTMLButtonElement) return element;
  throw new Error(`${name} is not a button`);
}

function taskRow(title: string): HTMLElement {
  const row = screen.getByText(title).closest("li");
  if (row === null) throw new Error(`${title} is not in a task row`);
  return row;
}

function confirmation() {
  return within(screen.getByTestId("confirm-destructive-dialog"));
}

function resetStores(): void {
  useProjectsStore.persist.setOptions({ name: projectsKey(null) });
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({
    page: null,
    createDialog: null,
    deleteDialog: null,
    newTaskRequest: null,
  });
  // After the reset, which is itself written.
  window.localStorage.clear();
}

describe("project dialogs", () => {
  beforeEach(() => {
    host.resolutionsById.clear();
    host.tasksById.clear();
    resetStores();
  });

  afterEach(() => {
    cleanup();
    resetStores();
  });

  it("creates a named project, files the task and opens Knowledge", async () => {
    const user = userEvent.setup();
    useProjectSurfaceStore.getState().openCreateProject({
      fileTaskId: "task-1",
      fileTaskTitle: "Fix login",
      bindDraftId: null,
    });
    renderHost();

    expect(screen.getByLabelText("Custom project color")).toBeDefined();
    await user.type(textbox("Name"), "   ");
    expect(button("Create project").disabled).toBe(true);
    await user.type(textbox("Name"), "Billing");
    await user.click(button("Create project"));

    const { projects } = useProjectsStore.getState();
    expect(projects).toMatchObject([
      { name: "Billing", tasks: [{ taskId: "task-1", title: "Fix login" }] },
    ]);
    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: projects[0].id,
      tab: "knowledge",
      noteId: null,
    });
    expect(useProjectSurfaceStore.getState().createDialog).toBeNull();
    expect(textbox("Instructions").value).toBe("");
  });

  it("saves or discards a note edit and asks before leaving a dirty one", async () => {
    const user = userEvent.setup();
    openPage(NOTE_PROJECT, "knowledge");
    await user.click(screen.getByRole("button", { name: /Release checklist/ }));

    await user.clear(textbox("Note"));
    await user.type(textbox("Note"), "New body");
    await user.click(button("Save"));
    expect(storedProject().notes[0].body).toBe("New body");

    await user.type(textbox("Note"), " draft");
    await user.click(button("Discard"));
    expect(textbox("Note").value).toBe("New body");

    await user.type(textbox("Note"), " again");
    await user.click(button("Instructions"));
    await user.click(confirmation().getByRole("button", { name: "Cancel" }));
    expect(textbox("Note").value).toBe("New body again");

    await user.click(button("Instructions"));
    await user.click(confirmation().getByRole("button", { name: "Discard" }));
    expect(textbox("Instructions").value).toBe("Keep it short.");
    expect(storedProject().notes[0].body).toBe("New body");
  });

  it("unfiles a task removed from the project", async () => {
    const user = userEvent.setup();
    openPage(
      projectFixture({
        tasks: [
          {
            taskId: "task-1",
            title: "Fix login",
            addedAt: 1,
            startedByMainChat: false,
          },
        ],
      }),
      "tasks",
    );

    await user.click(button("Remove from project"));

    expect(storedProject().tasks).toEqual([]);
  });

  it("keeps the stored title when the host answers with its placeholder", () => {
    host.tasksById.set("task-1", {
      ...poolListedTaskAt16({
        id: "task-1",
        title: "Untitled",
        grant: null,
        pinned: false,
        updatedAt: 1,
      }),
      listedByPeerId: "host-a",
    });
    openPage(
      projectFixture({
        tasks: [
          {
            taskId: "task-1",
            title: "Fix login",
            addedAt: 1,
            startedByMainChat: false,
          },
        ],
      }),
      "tasks",
    );

    expect(button("Fix login").disabled).toBe(false);
    expect(storedProject().tasks[0].title).toBe("Fix login");
  });

  it("keeps a task reported gone until it is removed by hand", async () => {
    const user = userEvent.setup();
    host.resolutionsById.set("task-gone", { status: "confirmed-absent" });
    host.resolutionsById.set("task-unknown", {
      status: "unknown",
      reason: "transport",
    });
    openPage(
      projectFixture({
        tasks: [
          {
            taskId: "task-gone",
            title: "Gone task",
            addedAt: 2,
            startedByMainChat: false,
          },
          {
            taskId: "task-unknown",
            title: "Unknown task",
            addedAt: 1,
            startedByMainChat: false,
          },
        ],
      }),
      "tasks",
    );

    const gone = within(taskRow("Gone task"));
    expect(gone.getByText("No longer available")).toBeDefined();
    // Removal is the only control: the title itself opens nothing.
    expect(
      gone.getAllByRole("button").map((entry) => entry.textContent),
    ).toEqual(["Remove from project"]);
    expect(button("Unknown task").disabled).toBe(false);
    expect(storedProject().tasks.map((task) => task.taskId)).toEqual([
      "task-gone",
      "task-unknown",
    ]);

    await user.click(gone.getByRole("button", { name: "Remove from project" }));

    expect(storedProject().tasks.map((task) => task.taskId)).toEqual([
      "task-unknown",
    ]);
  });

  it("removes a folder of another computer", async () => {
    const user = userEvent.setup();
    openPage(projectFixture({ folders: folderFixtures(1) }), "repositories");

    expect(
      screen.getByRole("heading", { name: "Another computer" }),
    ).toBeDefined();
    await user.click(button("Remove folder 0"));

    expect(storedProject().folders).toEqual([]);
  });

  it("asks before deleting a project", async () => {
    const user = userEvent.setup();
    openPage(projectFixture({}), "settings");
    useSideTabStripStore.setState({
      foldedProjectIds: ["project-a", "project-b"],
    });

    await user.click(button("Delete project"));
    expect(useProjectsStore.getState().projects).toHaveLength(1);
    await user.click(confirmation().getByRole("button", { name: "Delete" }));

    expect(useProjectsStore.getState().projects).toEqual([]);
    expect(useProjectSurfaceStore.getState().page).toBeNull();
    // Group by Project's fold of it goes too.
    expect(useSideTabStripStore.getState().foldedProjectIds).toEqual([
      "project-b",
    ]);
  });

  it("deletes a project named from elsewhere and keeps the open page", async () => {
    const user = userEvent.setup();
    useProjectsStore.setState({
      projects: [
        projectFixture({}),
        projectFixture({ id: "project-b", name: "Project B" }),
      ],
    });
    useProjectSurfaceStore.getState().openProjectPage("project-b", "tasks");
    renderHost();

    act(() => {
      useProjectSurfaceStore.getState().openDeleteProject("project-a");
    });
    await user.click(confirmation().getByRole("button", { name: "Delete" }));

    expect(
      useProjectsStore.getState().projects.map((project) => project.id),
    ).toEqual(["project-b"]);
    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "project-b",
      tab: "tasks",
      noteId: null,
    });
  });

  it("opens an archived project read-only, with Restore and Delete", async () => {
    const user = userEvent.setup();
    openPage(
      {
        ...NOTE_PROJECT,
        archived: true,
        tasks: [
          {
            taskId: "task-1",
            title: "Fix login",
            addedAt: 1,
            startedByMainChat: false,
          },
        ],
      },
      "tasks",
    );

    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Remove from project" }),
    ).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Knowledge" }));
    expect(screen.queryByRole("button", { name: "Add note" })).toBeNull();
    expect(textbox("Instructions").readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Release checklist/ }));
    expect(textbox("Note").readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(textbox("Name").readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    await user.click(button("Restore project"));
    expect(storedProject().archived).toBe(false);

    act(() => {
      useProjectsStore.getState().setProjectArchived({
        projectId: "project-a",
        archived: true,
        now: 2,
      });
    });
    await user.click(button("Delete project"));
    await user.click(confirmation().getByRole("button", { name: "Delete" }));
    expect(useProjectsStore.getState().projects).toEqual([]);
  });
});
