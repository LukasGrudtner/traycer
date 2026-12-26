/**
 * What the person keeps, and is told, when storage refuses a projects write.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDialogHost } from "@/components/projects/project-dialog-host";
import { HostRuntimeTestProvider } from "@/lib/host/__tests__/host-runtime-test-provider";
import { projectsKey } from "@/lib/persist";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  PROJECT_FOLDERS_MAX_COUNT,
  PROJECTS_MAX_COUNT,
} from "@/lib/projects/project-model";
import { serializeProjectFile } from "@/lib/projects/project-transfer";
import {
  useProjectSurfaceStore,
  type ProjectPageTab,
} from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const NOT_SAVED = "Couldn't save your project changes.";

const picked = vi.hoisted(() => ({
  pickAndPrepareFolders: vi.fn(() =>
    Promise.resolve({
      hostId: "host-a",
      folders: [
        {
          workspacePath: "/work/new",
          workspaceName: "new folder",
          repoIdentifier: null,
        },
      ],
    }),
  ),
}));

vi.mock("@/hooks/workspace/use-workspace-folder-actions", () => ({
  useWorkspaceFolderActionsForClient: () => ({
    pickAndPrepareFolders: picked.pickAndPrepareFolders,
    isPreparing: false,
  }),
}));

// The Tasks tab navigates when a task is opened; no router is mounted here.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => Promise.resolve(),
  useRouterState: (options: {
    readonly select: (state: {
      readonly location: { readonly pathname: string };
    }) => string;
  }) => options.select({ location: { pathname: "/" } }),
}));

vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "host-a",
}));

vi.mock("@/hooks/host/use-host-directory-list-query", () => ({
  useHostDirectoryList: () => ({ data: undefined }),
  useHostDirectoryListQuery: () => ({ data: undefined }),
}));

const PROJECT = projectFixture({
  notes: [
    {
      id: "note-a",
      title: "Release checklist",
      body: "Body",
      includeInNewTasks: false,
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

function openPage(tab: ProjectPageTab): void {
  useProjectsStore.setState({ projects: [PROJECT] });
  useProjectSurfaceStore.getState().openProjectPage(PROJECT.id, tab);
  renderHost();
}

function openCreate(): void {
  useProjectsStore.setState({ projects: [PROJECT] });
  useProjectSurfaceStore.getState().openCreateProject({
    fileTaskId: null,
    fileTaskTitle: null,
    bindDraftId: null,
  });
  renderHost();
}

/** Refuses every write from here on, as a full Local Storage does. */
function fillStorage(): void {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("quota", "QuotaExceededError");
  });
}

function toastMessages(error: {
  readonly mock: { readonly calls: ReadonlyArray<ReadonlyArray<unknown>> };
}): readonly unknown[] {
  return error.mock.calls.map((call) => call[0]);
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

beforeEach(resetStores);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetStores();
});

describe("saving an edit that storage refuses", () => {
  it.each([
    {
      editor: "settings",
      tab: "settings",
      note: null,
      field: "Name",
      value: "Project A edited",
    },
    {
      editor: "instructions",
      tab: "knowledge",
      note: null,
      field: "Instructions",
      value: " edited",
    },
    {
      editor: "note",
      tab: "knowledge",
      note: /Release checklist/,
      field: "Note",
      value: "Body edited",
    },
  ] as const)(
    "keeps the typed edit in the $editor editor, still unsaved",
    async ({ tab, note, field, value }) => {
      const user = userEvent.setup();
      openPage(tab);
      if (note !== null) {
        await user.click(screen.getByRole("button", { name: note }));
      }
      const textbox = screen.getByRole("textbox", { name: field });
      await user.type(textbox, " edited");
      const stored = window.localStorage.getItem(projectsKey(null));
      fillStorage();

      await user.click(screen.getByRole("button", { name: "Save" }));

      expect(screen.getByRole("textbox", { name: field })).toHaveProperty(
        "value",
        value,
      );
      expect(screen.getByRole("button", { name: "Save" })).toHaveProperty(
        "disabled",
        false,
      );
      expect(useProjectsStore.getState().projects).toEqual([PROJECT]);
      expect(window.localStorage.getItem(projectsKey(null))).toBe(stored);
    },
  );
});

describe("adding what storage refuses", () => {
  it("keeps the create dialog and does not blame the project limit", async () => {
    const user = userEvent.setup();
    openCreate();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Billing");
    const error = vi.spyOn(toast, "error");
    fillStorage();

    await user.click(screen.getByRole("button", { name: "Create project" }));

    expect(toastMessages(error)).toEqual([NOT_SAVED]);
    expect(
      screen.queryByText(
        new RegExp(`You can have up to ${PROJECTS_MAX_COUNT} projects`),
      ),
    ).toBeNull();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty(
      "value",
      "Billing",
    );
    expect(useProjectsStore.getState().projects).toEqual([PROJECT]);
    expect(useProjectSurfaceStore.getState().page).toBeNull();
  });

  it("opens the new project's empty task list when only the filing is refused", async () => {
    const user = userEvent.setup();
    useProjectsStore.setState({ projects: [PROJECT] });
    useProjectSurfaceStore.getState().openCreateProject({
      fileTaskId: "task-to-file",
      fileTaskTitle: "Fix login",
      bindDraftId: null,
    });
    renderHost();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Billing");
    const error = vi.spyOn(toast, "error");
    const writeThrough = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(
      function refuseTheTask(key: string, value: string) {
        if (value.includes("task-to-file")) {
          throw new DOMException("quota", "QuotaExceededError");
        }
        writeThrough(key, value);
      },
    );

    await user.click(screen.getByRole("button", { name: "Create project" }));

    expect(toastMessages(error)).toEqual([NOT_SAVED]);
    expect(screen.queryByRole("heading", { name: "New project" })).toBeNull();
    const created = useProjectsStore.getState().projects[1];
    expect(created.name).toBe("Billing");
    expect(created.tasks).toEqual([]);
    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: created.id,
      tab: "tasks",
      noteId: null,
    });
    expect(screen.getByText("No tasks in this project yet.")).toBeDefined();
  });

  it("adds no note and keeps the open one", async () => {
    const user = userEvent.setup();
    openPage("knowledge");
    await user.click(screen.getByRole("button", { name: /Release checklist/ }));
    const error = vi.spyOn(toast, "error");
    fillStorage();

    await user.click(screen.getByRole("button", { name: "Add note" }));

    expect(toastMessages(error)).toEqual([NOT_SAVED]);
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Body",
    );
    expect(useProjectsStore.getState().projects).toEqual([PROJECT]);
  });

  it("imports nothing and does not blame the project limit", async () => {
    const user = userEvent.setup();
    openCreate();
    const error = vi.spyOn(toast, "error");
    fillStorage();

    await user.upload(
      screen.getByTestId("project-import-input"),
      new File(
        [serializeProjectFile(projectFixture({ name: "Shared" }), false)],
        "shared.traycer-project.json",
        { type: "application/json" },
      ),
    );

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(toastMessages(error)).toEqual([NOT_SAVED]);
    expect(useProjectsStore.getState().projects).toEqual([PROJECT]);
    expect(useProjectSurfaceStore.getState().page).toBeNull();
    expect(screen.getByRole("heading", { name: "New project" })).toBeDefined();
  });

  it("adds no folder and does not blame the folder limit", async () => {
    const user = userEvent.setup();
    openPage("repositories");
    const error = vi.spyOn(toast, "error");
    fillStorage();

    await user.click(screen.getByRole("button", { name: "Add folder" }));

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(toastMessages(error)).toEqual([NOT_SAVED]);
    expect(screen.getByText("No folders yet.")).toBeDefined();
    expect(
      screen.queryByText(
        new RegExp(`up to ${PROJECT_FOLDERS_MAX_COUNT} folders`),
      ),
    ).toBeNull();
  });
});

describe("deleting when storage refuses the write", () => {
  it("keeps the note open with its unsaved edit", async () => {
    const user = userEvent.setup();
    openPage("knowledge");
    await user.click(screen.getByRole("button", { name: /Release checklist/ }));
    await user.type(screen.getByRole("textbox", { name: "Note" }), " edited");
    fillStorage();

    await user.click(screen.getByRole("button", { name: "Delete note" }));
    await user.click(screen.getByTestId("confirm-action"));

    expect(screen.getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Body edited",
    );
    expect(useProjectsStore.getState().projects).toEqual([PROJECT]);
  });

  it("keeps the project's page open", async () => {
    const user = userEvent.setup();
    openPage("settings");
    fillStorage();

    await user.click(screen.getByRole("button", { name: "Delete project" }));
    await user.click(screen.getByTestId("confirm-action"));

    expect(screen.getByTestId("project-page")).toBeDefined();
    expect(useProjectsStore.getState().projects).toEqual([PROJECT]);
  });
});
