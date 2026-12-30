import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent, type UserEvent } from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ProjectsRailTile,
  ProjectsSection,
} from "@/components/layout/tabs/side-strip/projects-section";
import { ProjectDialogHost } from "@/components/projects/project-dialog-host";
import { projectsKey } from "@/lib/persist";
import {
  projectFixture,
  taskFixtures,
} from "@/lib/projects/__tests__/project-fixtures";
import { PROJECTS_MAX_COUNT, type Project } from "@/lib/projects/project-model";
import { serializeProjectFile } from "@/lib/projects/project-transfer";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const saves = vi.hoisted(() => ({
  saveBlobToDisk:
    vi.fn<
      (blob: Blob, name: string) => Promise<{ name: string; path: null } | null>
    >(),
}));

vi.mock("@/lib/files/save-blob-to-disk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/files/save-blob-to-disk")>()),
  saveBlobToDisk: saves.saveBlobToDisk,
}));

vi.mock("@/lib/files/saved-file-toast", () => ({
  toastSavedFile: () => undefined,
}));

// The project page's host-backed reads, none of which export or import uses.
vi.mock("@/hooks/epic/use-epic-get-task-contexts-query", async (original) => ({
  ...(await original<
    typeof import("@/hooks/epic/use-epic-get-task-contexts-query")
  >()),
  useEpicGetTaskContexts: () => ({
    tasksById: new Map(),
    resolutionsById: new Map(),
    localHomedTaskIds: new Set<string>(),
  }),
}));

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

const SHARED = projectFixture({ name: "Shared", instructions: "Be brief." });

function projectFile(contents: string): File {
  return new File([contents], "shared.traycer-project.json", {
    type: "application/json",
  });
}

function renderDialogs(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectDialogHost />
    </QueryClientProvider>,
  );
}

function storedProjects(): readonly Project[] {
  return useProjectsStore.getState().projects;
}

/** Waits for the one project an import adds. */
async function importedProject(): Promise<Project> {
  await waitFor(() => expect(storedProjects()).toHaveLength(1));
  return storedProjects()[0];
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
  useSideTabStripStore.setState({ projectsFolded: false });
  // After the reset, which is itself written.
  window.localStorage.clear();
}

beforeEach(() => {
  resetStores();
  saves.saveBlobToDisk.mockReset();
  saves.saveBlobToDisk.mockImplementation((_blob, name) =>
    Promise.resolve({ name, path: null }),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetStores();
});

describe("exporting a project", () => {
  const PROJECT = projectFixture({
    name: "Launch: v2/Beta",
    tasks: taskFixtures(2),
  });

  async function openExport(user: UserEvent): Promise<HTMLElement> {
    await user.click(screen.getByRole("button", { name: "Export…" }));
    return screen.getByRole("checkbox", { name: "Include the task list" });
  }

  function openSettings(): void {
    useProjectsStore.setState({ projects: [PROJECT] });
    useProjectSurfaceStore.getState().openProjectPage(PROJECT.id, "settings");
    renderDialogs();
  }

  it.each([
    { includeTasks: false, tasks: [] },
    { includeTasks: true, tasks: PROJECT.tasks },
  ])(
    "saves a named file, with the task list: $includeTasks",
    async ({ includeTasks, tasks }) => {
      const user = userEvent.setup();
      openSettings();

      const checkbox = await openExport(user);
      expect(checkbox.getAttribute("aria-checked")).toBe("false");
      if (includeTasks) await user.click(checkbox);
      await user.click(screen.getByRole("button", { name: "Export" }));

      await waitFor(() =>
        expect(
          screen.queryByRole("heading", { name: "Export project" }),
        ).toBeNull(),
      );
      expect(saves.saveBlobToDisk).toHaveBeenCalledOnce();
      const [blob, name] = saves.saveBlobToDisk.mock.calls[0];
      expect(name).toBe("Launch v2 Beta.traycer-project.json");
      const written: unknown = JSON.parse(await blob.text());
      expect(written).toEqual({
        format: "traycer-project",
        version: 1,
        project: {
          ...PROJECT,
          tasks,
          // Never written: they only mean something where they were made.
          mainChat: undefined,
          labelId: undefined,
        },
      });
      expect(written).not.toHaveProperty("project.mainChat");
      expect(written).not.toHaveProperty("project.labelId");
    },
  );

  it.each([
    { edit: "", noted: false },
    { edit: " changed", noted: true },
  ])(
    "says unsaved edits are left out only when there are some: $noted",
    async ({ edit, noted }) => {
      const user = userEvent.setup();
      openSettings();
      if (edit !== "") {
        await user.type(screen.getByRole("textbox", { name: "Name" }), edit);
      }

      await openExport(user);

      const dialog = screen.getByRole("dialog", { name: "Export project" });
      expect(
        within(dialog).queryByText(/Unsaved edits are not included\./) !== null,
      ).toBe(noted);
    },
  );

  it("names the file project when the name has no safe character", async () => {
    const user = userEvent.setup();
    useProjectsStore.setState({
      projects: [{ ...PROJECT, name: "???" }],
    });
    useProjectSurfaceStore.getState().openProjectPage(PROJECT.id, "settings");
    renderDialogs();

    await openExport(user);
    await user.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() => expect(saves.saveBlobToDisk).toHaveBeenCalledOnce());
    expect(saves.saveBlobToDisk.mock.calls[0][1]).toBe(
      "project.traycer-project.json",
    );
  });

  it("stays open when the save is dismissed", async () => {
    const user = userEvent.setup();
    saves.saveBlobToDisk.mockResolvedValue(null);
    openSettings();

    await openExport(user);
    const confirm = screen.getByRole("button", { name: "Export" });
    await user.click(confirm);

    await waitFor(() => expect(saves.saveBlobToDisk).toHaveBeenCalledOnce());
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
    expect(
      screen.getByRole("heading", { name: "Export project" }),
    ).toBeDefined();
  });
});

describe("importing from the create dialog", () => {
  function openCreate(fileTaskId: string | null): void {
    useProjectSurfaceStore.getState().openCreateProject({
      fileTaskId,
      fileTaskTitle: null,
      bindDraftId: null,
    });
    renderDialogs();
  }

  async function pick(user: UserEvent, file: File): Promise<void> {
    const input = screen.getByTestId("project-import-input");
    const open = vi.spyOn(input, "click");
    await user.click(screen.getByRole("button", { name: "Import…" }));
    expect(open).toHaveBeenCalled();
    await user.upload(input, file);
  }

  it("creates the project, files the dialog's task and opens its page", async () => {
    const user = userEvent.setup();
    openCreate("task-9");

    await pick(user, projectFile(serializeProjectFile(SHARED, false)));

    const imported = await importedProject();
    expect(imported.name).toBe("Shared");
    expect(imported.instructions).toBe("Be brief.");
    expect(imported.tasks.map((task) => task.taskId)).toEqual(["task-9"]);
    expect(useProjectSurfaceStore.getState().createDialog).toBeNull();
    expect(useProjectSurfaceStore.getState().page).toMatchObject({
      projectId: imported.id,
      tab: "knowledge",
    });
  });

  it.each([
    {
      name: "a file that is not a project",
      existing: 0,
      contents: "{}",
      message: "This isn't a Traycer project file.",
    },
    {
      name: "a project over the limit",
      existing: PROJECTS_MAX_COUNT,
      contents: serializeProjectFile(SHARED, false),
      message: `You can have up to ${PROJECTS_MAX_COUNT} projects. Delete one to import another.`,
    },
  ])(
    "says why it refuses $name, and creates nothing",
    async ({ existing, contents, message }) => {
      const user = userEvent.setup();
      const error = vi.spyOn(toast, "error");
      useProjectsStore.setState({
        projects: Array.from({ length: existing }, (_, index) =>
          projectFixture({ id: `existing-${index}` }),
        ),
      });
      openCreate(null);

      await pick(user, projectFile(contents));

      await waitFor(() => expect(error).toHaveBeenCalledWith(message));
      expect(storedProjects()).toHaveLength(existing);
      expect(useProjectSurfaceStore.getState().page).toBeNull();
      expect(useProjectSurfaceStore.getState().createDialog).not.toBeNull();
    },
  );
});

describe("importing when storage is full", () => {
  it("keeps no project, says so, and writes again once there is room", async () => {
    const user = userEvent.setup();
    const error = vi.spyOn(toast, "error");
    const existing = projectFixture({ id: "existing", name: "Existing" });
    useProjectsStore.setState({ projects: [existing] });
    const stored = window.localStorage.getItem(projectsKey(null));
    useProjectSurfaceStore.getState().openCreateProject({
      fileTaskId: null,
      fileTaskTitle: null,
      bindDraftId: null,
    });
    renderDialogs();
    const refuse = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("quota", "QuotaExceededError");
      });

    await user.upload(
      screen.getByTestId("project-import-input"),
      projectFile(serializeProjectFile(SHARED, false)),
    );

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(error.mock.calls.map(([message]) => message)).toEqual([
      "Couldn't save your project changes.",
    ]);
    expect(storedProjects()).toEqual([existing]);
    expect(window.localStorage.getItem(projectsKey(null))).toBe(stored);
    expect(useProjectSurfaceStore.getState().page).toBeNull();
    expect(screen.getByRole("heading", { name: "New project" })).toBeDefined();

    refuse.mockRestore();
    useProjectsStore.getState().createProject({
      projectId: "later",
      name: "Later",
      color: "#112233",
      description: "",
      now: 2,
    });

    const written = window.localStorage.getItem(projectsKey(null));
    expect(written).toContain('"Later"');
    expect(written).not.toContain('"Shared"');
  });
});

describe("importing from the Projects section", () => {
  it.each(["expanded", "collapsed"] as const)(
    "creates the project and opens its page from the %s strip's menu",
    async (variant) => {
      const user = userEvent.setup();
      render(
        variant === "expanded" ? <ProjectsSection /> : <ProjectsRailTile />,
      );
      if (variant === "collapsed") {
        await user.click(screen.getByRole("button", { name: "Projects" }));
      }
      const input = screen.getByTestId("project-import-input");
      const open = vi.spyOn(input, "click");

      await user.click(screen.getByRole("button", { name: "New project" }));
      await user.click(
        await screen.findByRole("menuitem", { name: "Import…" }),
      );
      expect(open).toHaveBeenCalled();
      // The rail's popover closes on the pick; its picker's input does not.
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await user.upload(
        input,
        projectFile(serializeProjectFile(SHARED, false)),
      );

      const imported = await importedProject();
      expect(useProjectSurfaceStore.getState().page).toMatchObject({
        projectId: imported.id,
        tab: "knowledge",
      });
    },
  );
});
