import { createElement } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { toast, Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectsKey } from "@/lib/persist";
import {
  projectFixture,
  taskFixtures,
} from "@/lib/projects/__tests__/project-fixtures";
import { PROJECT_TASKS_MAX_COUNT } from "@/lib/projects/project-model";
import {
  selectActiveProjects,
  selectArchivedProjects,
  selectProject,
  selectTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

// The anonymous scope is the store's initial browser bucket.
const PROJECTS_PERSIST_KEY = "traycer-gui-app:projects:anon";

function create(projectId: string): boolean {
  return useProjectsStore.getState().createProject({
    projectId,
    name: projectId,
    color: "#112233",
    description: "",
    now: 1,
  });
}

function storedValue(name: string): string {
  return JSON.stringify({
    state: {
      projects: [
        {
          id: name,
          name,
          color: "#112233",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    },
    version: useProjectsStore.persist.getOptions().version,
  });
}

function persisted(): unknown {
  const value = window.localStorage.getItem(PROJECTS_PERSIST_KEY);
  return value === null ? null : JSON.parse(value);
}

function storeIds(): readonly string[] {
  return useProjectsStore.getState().projects.map((project) => project.id);
}

describe("useProjectsStore", () => {
  beforeEach(() => {
    useProjectsStore.persist.setOptions({ name: projectsKey(null) });
    useProjectsStore.setState({ projects: [] });
    // After the reset, which is itself written.
    window.localStorage.clear();
  });

  afterEach(() => {
    useProjectsStore.persist.setOptions({ name: projectsKey(null) });
    useProjectsStore.setState({ projects: [] });
    window.localStorage.clear();
  });

  it("writes what each action changes to storage", () => {
    const actions = useProjectsStore.getState();
    const expectStored = (projects: readonly object[]): void => {
      expect(persisted()).toMatchObject({ state: { projects }, version: 1 });
    };

    create("a");
    create("b");
    expectStored([{ id: "a" }, { id: "b" }]);
    actions.updateProject({
      projectId: "a",
      name: "Renamed",
      color: "#112233",
      description: "About",
      now: 2,
    });
    expectStored([{ name: "Renamed", description: "About" }, { id: "b" }]);
    actions.setProjectArchived({ projectId: "a", archived: true, now: 3 });
    expectStored([{ archived: true }, { id: "b" }]);
    actions.reorderProjects({ projectIds: ["b", "a"] });
    expectStored([{ id: "b" }, { id: "a" }]);
    actions.deleteProject({ projectId: "b" });
    expectStored([{ id: "a" }]);
    actions.addProjectFolders({
      projectId: "a",
      folders: [
        { hostId: "host-a", workspacePath: "/work", name: "work", repo: null },
      ],
      now: 4,
    });
    expectStored([{ folders: [{ workspacePath: "/work" }] }]);
    actions.removeProjectFolder({
      projectId: "a",
      hostId: "host-a",
      workspacePath: "/work",
      now: 5,
    });
    expectStored([{ folders: [] }]);
    actions.setProjectInstructions({
      projectId: "a",
      instructions: "Be brief",
      now: 6,
    });
    expectStored([{ instructions: "Be brief" }]);
    actions.upsertProjectNote({
      projectId: "a",
      noteId: "note-a",
      title: "Note",
      body: "Body",
      includeInNewTasks: true,
      source: null,
      now: 7,
    });
    expectStored([{ notes: [{ id: "note-a", body: "Body" }] }]);
    actions.removeProjectNote({ projectId: "a", noteId: "note-a", now: 8 });
    expectStored([{ notes: [] }]);
    actions.setProjectDefaults({
      projectId: "a",
      defaults: {
        harnessId: "claude",
        model: null,
        reasoningEffort: null,
        permissionMode: null,
        worktreeByFolderKey: {},
      },
      now: 8,
    });
    expectStored([{ defaults: { harnessId: "claude" } }]);
    actions.fileTask({
      projectId: "a",
      taskId: "task-a",
      title: "Task",
      now: 9,
    });
    expectStored([{ tasks: [{ taskId: "task-a", title: "Task" }] }]);
    actions.renameFiledTask({ taskId: "task-a", title: "Retitled", now: 10 });
    expectStored([{ tasks: [{ title: "Retitled" }] }]);
    actions.unfileTask({ taskId: "task-a", now: 11 });
    expectStored([{ tasks: [] }]);
  });

  it("writes what each main chat action changes to storage", () => {
    const actions = useProjectsStore.getState();
    create("a");
    const mainChat = {
      taskId: "task-main",
      chatId: "chat-main",
      hostId: "host-a",
      startedAt: 2,
    };
    const forget = {
      taskId: "task-main",
      chatId: null,
      hostId: null,
      now: 3,
    };

    expect(
      actions.setProjectMainChat({
        projectId: "a",
        mainChat,
        title: "Main chat",
        now: 2,
      }),
    ).toBe(true);
    expect(persisted()).toMatchObject({ state: { projects: [{ mainChat }] } });
    expect(
      actions.setProjectStartTasksAutomatically({
        projectId: "a",
        startTasksAutomatically: false,
        now: 3,
      }),
    ).toBe(true);
    expect(actions.forgetProjectMainChat(forget)).toBe(true);
    expect(persisted()).toMatchObject({
      state: {
        projects: [{ mainChat: null, startTasksAutomatically: false }],
      },
    });
  });

  it.each([
    { name: "an unknown project", projectId: "missing", tasks: 0 },
    { name: "a full project", projectId: "a", tasks: PROJECT_TASKS_MAX_COUNT },
  ])(
    "answers false for a main chat $name did not take",
    ({ projectId, tasks }) => {
      useProjectsStore.setState({
        projects: [projectFixture({ id: "a", tasks: taskFixtures(tasks) })],
      });

      expect(
        useProjectsStore.getState().setProjectMainChat({
          projectId,
          mainChat: {
            taskId: "task-main",
            chatId: "chat-main",
            hostId: "host-a",
            startedAt: 2,
          },
          title: "Main chat",
          now: 2,
        }),
      ).toBe(false);
    },
  );

  it("does not write when an action changes nothing", () => {
    useProjectsStore.getState().deleteProject({ projectId: "missing" });

    expect(window.localStorage.getItem(PROJECTS_PERSIST_KEY)).toBeNull();
  });

  it("rehydrates corrupted stored data into a valid state", async () => {
    window.localStorage.setItem(
      PROJECTS_PERSIST_KEY,
      JSON.stringify({
        state: {
          projects: [
            "garbage",
            {
              id: "a",
              name: "A",
              color: "#112233",
              createdAt: 1,
              updatedAt: 1,
              tasks: "garbage",
            },
          ],
        },
        version: 1,
      }),
    );

    await useProjectsStore.persist.rehydrate();

    expect(useProjectsStore.getState().projects).toEqual([
      {
        id: "a",
        name: "A",
        color: "#112233",
        description: "",
        archived: false,
        createdAt: 1,
        updatedAt: 1,
        folders: [],
        instructions: "",
        notes: [],
        tasks: [],
        defaults: null,
        mainChat: null,
        startTasksAutomatically: true,
        labelId: null,
      },
    ]);
  });

  it("answers the same references from its selectors for unchanged data", () => {
    create("active");
    create("archived");
    useProjectsStore
      .getState()
      .setProjectArchived({ projectId: "archived", archived: true, now: 2 });
    useProjectsStore.getState().fileTask({
      projectId: "active",
      taskId: "task-a",
      title: "Task",
      now: 3,
    });
    const before = useProjectsStore.getState();
    const active = selectActiveProjects(before);
    const archived = selectArchivedProjects(before);
    const project = selectProject(before, "active");

    expect(active.map((entry) => entry.id)).toEqual(["active"]);
    expect(archived.map((entry) => entry.id)).toEqual(["archived"]);
    expect(selectActiveProjects(before)).toBe(active);
    expect(selectTaskProject(before, "task-a")).toBe(project);
    expect(selectTaskProject(before, "missing")).toBeNull();
    expect(selectProject(before, "missing")).toBeNull();

    // A change to the archived project leaves the active selection alone.
    useProjectsStore.getState().setProjectInstructions({
      projectId: "archived",
      instructions: "Changed",
      now: 4,
    });
    const after = useProjectsStore.getState();

    expect(selectActiveProjects(after)).toBe(active);
    expect(selectProject(after, "active")).toBe(project);
    expect(selectArchivedProjects(after)).not.toBe(archived);
  });

  it("rehydrates on a storage event for its current name only", async () => {
    const mine = projectsKey("projects-test-owner-a");
    const other = projectsKey("projects-test-owner-b");
    useProjectsStore.persist.setOptions({ name: mine });
    window.localStorage.setItem(mine, storedValue("mine"));
    window.localStorage.setItem(other, storedValue("other"));

    window.dispatchEvent(new StorageEvent("storage", { key: other }));
    window.dispatchEvent(
      new StorageEvent("storage", { key: PROJECTS_PERSIST_KEY }),
    );
    // Local Storage hydrates within the event, so this is not a race.
    expect(storeIds()).toEqual([]);

    window.dispatchEvent(new StorageEvent("storage", { key: mine }));

    await vi.waitFor(() => {
      expect(storeIds()).toEqual(["mine"]);
    });
  });

  it("empties itself when another window clears Local Storage", async () => {
    create("a");
    window.localStorage.clear();

    window.dispatchEvent(new StorageEvent("storage", { key: null }));

    await vi.waitFor(() => {
      expect(storeIds()).toEqual([]);
    });
    expect(window.localStorage.getItem(PROJECTS_PERSIST_KEY)).toBeNull();
  });

  it("loses nothing of a value the 1.5 app saved, through a change", async () => {
    const folderKey = JSON.stringify(["host-a", "/work/app"]);
    const saved = {
      id: "project-a",
      name: "Storefront",
      color: "#3366aa",
      description: "The shop",
      archived: false,
      createdAt: 10,
      updatedAt: 20,
      folders: [
        {
          hostId: "host-a",
          workspacePath: "/work/app",
          name: "app",
          repo: { owner: "acme", repo: "app" },
        },
      ],
      instructions: "Ask before migrating.",
      notes: [
        {
          id: "note-a",
          title: "Checkout",
          body: "Two steps.",
          includeInNewTasks: true,
          updatedAt: 15,
          source: { taskId: "task-a", artifactTitle: "Checkout plan" },
        },
      ],
      tasks: [
        {
          taskId: "task-main",
          title: "Main chat",
          addedAt: 11,
          startedByMainChat: false,
        },
        {
          taskId: "task-a",
          title: "Checkout",
          addedAt: 12,
          startedByMainChat: true,
        },
      ],
      defaults: {
        harnessId: "claude",
        model: "opus",
        reasoningEffort: "high",
        permissionMode: "supervised",
        worktreeByFolderKey: {
          [folderKey]: {
            kind: "local",
            workspacePath: "/work/app",
            repoIdentifier: { owner: "acme", repo: "app" },
            isPrimary: true,
          },
        },
      },
      mainChat: {
        taskId: "task-main",
        chatId: "chat-main",
        hostId: "host-a",
        startedAt: 13,
      },
      startTasksAutomatically: false,
      labelId: "label-1",
    };
    window.localStorage.setItem(
      PROJECTS_PERSIST_KEY,
      JSON.stringify({ state: { projects: [saved] }, version: 1 }),
    );
    await useProjectsStore.persist.rehydrate();

    useProjectsStore.getState().updateProject({
      projectId: "project-a",
      name: "Shop",
      color: "#3366aa",
      description: "The shop",
      now: 30,
    });

    expect(persisted()).toEqual({
      state: { projects: [{ ...saved, name: "Shop", updatedAt: 30 }] },
      version: 1,
    });
  });
});

describe("useProjectsStore when storage refuses a write", () => {
  function refuseWrites(error: Error): void {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw error;
    });
  }

  const quota = (): DOMException =>
    new DOMException("quota", "QuotaExceededError");

  function reset(): void {
    useProjectsStore.persist.setOptions({ name: projectsKey(null) });
    useProjectsStore.setState({ projects: [] });
    window.localStorage.clear();
  }

  beforeEach(reset);

  afterEach(() => {
    cleanup();
    toast.dismiss();
    vi.restoreAllMocks();
    reset();
  });

  it("keeps the stored value, matches it in memory and answers false", () => {
    expect(create("a")).toBe(true);
    const stored = window.localStorage.getItem(PROJECTS_PERSIST_KEY);
    const before = useProjectsStore.getState().projects;
    refuseWrites(quota());

    expect(create("b")).toBe(false);
    expect(
      useProjectsStore.getState().setProjectInstructions({
        projectId: "a",
        instructions: "Too long to keep",
        now: 2,
      }),
    ).toBe(false);

    expect(window.localStorage.getItem(PROJECTS_PERSIST_KEY)).toBe(stored);
    expect(useProjectsStore.getState().projects).toEqual(before);
  });

  it("holds no project when the first one ever is refused", () => {
    refuseWrites(quota());

    expect(create("a")).toBe(false);

    expect(storeIds()).toEqual([]);
    expect(window.localStorage.getItem(PROJECTS_PERSIST_KEY)).toBeNull();
  });

  it("answers true for a change of nothing, which is not written", () => {
    refuseWrites(quota());

    expect(
      useProjectsStore.getState().deleteProject({ projectId: "missing" }),
    ).toBe(true);
  });

  it("tells the person once, however many writes are refused", async () => {
    render(createElement(Toaster));
    refuseWrites(quota());

    act(() => {
      create("a");
      create("b");
    });
    await screen.findByText("Couldn't save your project changes.");
    act(() => {
      create("c");
    });

    expect(
      screen.getAllByText("Couldn't save your project changes."),
    ).toHaveLength(1);
  });

  it("answers false for a task's new title, and tells the person nothing", () => {
    expect(create("a")).toBe(true);
    expect(
      useProjectsStore.getState().fileTask({
        projectId: "a",
        taskId: "task-a",
        title: "Checkout",
        now: 2,
      }),
    ).toBe(true);
    refuseWrites(quota());
    const error = vi.spyOn(toast, "error");

    expect(
      useProjectsStore
        .getState()
        .renameFiledTask({ taskId: "task-a", title: "Payments", now: 3 }),
    ).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });

  it("passes on an error that is not a refused write", () => {
    refuseWrites(new TypeError("broken"));
    const error = vi.spyOn(toast, "error");

    expect(() => create("a")).toThrow("broken");
    expect(error).not.toHaveBeenCalled();
  });
});
