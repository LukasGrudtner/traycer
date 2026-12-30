import { describe, expect, it } from "vitest";
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_FOLDERS_MAX_COUNT,
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_TASKS_MAX_COUNT,
  PROJECTS_MAX_COUNT,
  projectFolderKey,
  type ProjectTaskDefaults,
  type ProjectsState,
} from "@/lib/projects/project-model";
import {
  addProjectFolders,
  createProject,
  deleteProject,
  fileTask,
  forgetProjectMainChat,
  removeProjectFolder,
  removeProjectNote,
  renameFiledTask,
  reorderProjects,
  setProjectArchived,
  setProjectDefaults,
  setProjectInstructions,
  setProjectMainChat,
  setProjectStartTasksAutomatically,
  unfileTask,
  updateProject,
  upsertProjectNote,
} from "@/lib/projects/project-operations";
import {
  folderFixtures,
  noteFixtures,
  projectFixture,
  taskFixtures,
} from "./project-fixtures";

const FILED = {
  taskId: "filed",
  title: "Filed",
  addedAt: 1,
  startedByMainChat: false,
};

const STATE: ProjectsState = {
  projects: [
    projectFixture({
      id: "a",
      folders: folderFixtures(1),
      instructions: "Be brief",
      notes: noteFixtures(1),
      tasks: [FILED],
    }),
    projectFixture({ id: "b" }),
  ],
};

const CREATE = {
  projectId: "new",
  name: "New",
  color: "#445566",
  description: "",
  now: 2,
};

const UPDATE = {
  projectId: "a",
  name: "Renamed",
  color: "#445566",
  description: "",
  now: 2,
};

const NOTE = {
  projectId: "a",
  noteId: "new-note",
  title: "",
  body: "",
  includeInNewTasks: false,
  source: null,
  now: 2,
};

const FOLDER_KEY = projectFolderKey("host-a", "/work/0");

const WORKTREE_DEFAULTS: ProjectTaskDefaults = {
  harnessId: null,
  model: null,
  reasoningEffort: null,
  permissionMode: null,
  worktreeByFolderKey: {
    [FOLDER_KEY]: {
      kind: "local",
      workspacePath: "/work/0",
      repoIdentifier: null,
      isPrimary: true,
    },
  },
};

const NO_DEFAULTS: ProjectTaskDefaults = {
  ...WORKTREE_DEFAULTS,
  worktreeByFolderKey: {},
};

const FULL_STATE: ProjectsState = {
  projects: [
    projectFixture({
      id: "a",
      folders: folderFixtures(PROJECT_FOLDERS_MAX_COUNT),
      notes: noteFixtures(PROJECT_NOTES_MAX_COUNT),
      tasks: taskFixtures(PROJECT_TASKS_MAX_COUNT),
    }),
    projectFixture({ id: "b", tasks: [FILED] }),
  ],
};

interface OperationCase {
  readonly label: string;
  readonly state: ProjectsState;
  readonly run: (state: ProjectsState) => ProjectsState;
}

const REFUSED: readonly OperationCase[] = [
  {
    label: "a blank name",
    state: STATE,
    run: (state) => createProject(state, { ...CREATE, name: "  " }),
  },
  {
    label: "a name over the limit",
    state: STATE,
    run: (state) =>
      updateProject(state, {
        ...UPDATE,
        name: "n".repeat(PROJECT_NAME_MAX_LENGTH + 1),
      }),
  },
  {
    label: "a colour that is not #rrggbb",
    state: STATE,
    run: (state) => createProject(state, { ...CREATE, color: "red" }),
  },
  {
    label: "a description over the limit",
    state: STATE,
    run: (state) =>
      updateProject(state, {
        ...UPDATE,
        description: "d".repeat(PROJECT_DESCRIPTION_MAX_LENGTH + 1),
      }),
  },
  {
    label: "one project too many",
    state: {
      projects: Array.from({ length: PROJECTS_MAX_COUNT }, (_, index) =>
        projectFixture({ id: `project-${index}` }),
      ),
    },
    run: (state) => createProject(state, CREATE),
  },
  {
    label: "one folder too many",
    state: FULL_STATE,
    run: (state) =>
      addProjectFolders(state, {
        projectId: "a",
        folders: [
          {
            hostId: "host-b",
            workspacePath: "/more",
            name: "more",
            repo: null,
          },
        ],
        now: 2,
      }),
  },
  {
    label: "instructions over the limit",
    state: STATE,
    run: (state) =>
      setProjectInstructions(state, {
        projectId: "a",
        instructions: "i".repeat(PROJECT_INSTRUCTIONS_MAX_LENGTH + 1),
        now: 2,
      }),
  },
  {
    label: "one note too many",
    state: FULL_STATE,
    run: (state) => upsertProjectNote(state, NOTE),
  },
  {
    label: "a note title over the limit",
    state: STATE,
    run: (state) =>
      upsertProjectNote(state, {
        ...NOTE,
        title: "t".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH + 1),
      }),
  },
  {
    label: "a note source title over the limit",
    state: STATE,
    run: (state) =>
      upsertProjectNote(state, {
        ...NOTE,
        source: {
          taskId: "task-a",
          artifactTitle: "t".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH + 1),
        },
      }),
  },
  {
    label: "a note body over the limit",
    state: STATE,
    run: (state) =>
      upsertProjectNote(state, {
        ...NOTE,
        body: "b".repeat(PROJECT_NOTE_BODY_MAX_LENGTH + 1),
      }),
  },
  // The task stays in "b": a refused move does not unfile it first.
  {
    label: "a task moved into a full project",
    state: FULL_STATE,
    run: (state) =>
      fileTask(state, {
        projectId: "a",
        taskId: FILED.taskId,
        title: FILED.title,
        now: 2,
      }),
  },
];

const UNCHANGED: readonly OperationCase[] = [
  {
    label: "creating with a taken id",
    state: STATE,
    run: (state) => createProject(state, { ...CREATE, projectId: "a" }),
  },
  {
    label: "updating to the same values",
    state: STATE,
    run: (state) =>
      updateProject(state, {
        projectId: "a",
        name: " Project A ",
        color: "#112233",
        description: "",
        now: 2,
      }),
  },
  {
    label: "setting the current archived flag",
    state: STATE,
    run: (state) =>
      setProjectArchived(state, { projectId: "a", archived: false, now: 2 }),
  },
  {
    label: "deleting an unknown project",
    state: STATE,
    run: (state) => deleteProject(state, { projectId: "missing" }),
  },
  {
    label: "reordering into the current order",
    state: STATE,
    run: (state) => reorderProjects(state, { projectIds: ["a", "b"] }),
  },
  {
    label: "adding a folder already there",
    state: STATE,
    run: (state) =>
      addProjectFolders(state, {
        projectId: "a",
        folders: folderFixtures(1),
        now: 2,
      }),
  },
  {
    label: "removing an unknown folder",
    state: STATE,
    run: (state) =>
      removeProjectFolder(state, {
        projectId: "a",
        hostId: "host-b",
        workspacePath: "/work/0",
        now: 2,
      }),
  },
  {
    label: "setting the current instructions",
    state: STATE,
    run: (state) =>
      setProjectInstructions(state, {
        projectId: "a",
        instructions: "Be brief",
        now: 2,
      }),
  },
  {
    label: "setting defaults that choose nothing where there are none",
    state: STATE,
    run: (state) =>
      setProjectDefaults(state, {
        projectId: "a",
        defaults: NO_DEFAULTS,
        now: 2,
      }),
  },
  {
    label: "setting defaults on an unknown project",
    state: STATE,
    run: (state) =>
      setProjectDefaults(state, {
        projectId: "missing",
        defaults: WORKTREE_DEFAULTS,
        now: 2,
      }),
  },
  {
    label: "saving a note as it is",
    state: STATE,
    run: (state) =>
      upsertProjectNote(state, {
        ...NOTE,
        noteId: "note-0",
        title: "note 0",
      }),
  },
  {
    label: "removing an unknown note",
    state: STATE,
    run: (state) =>
      removeProjectNote(state, { projectId: "a", noteId: "missing", now: 2 }),
  },
  {
    label: "filing into an unknown project",
    state: STATE,
    run: (state) =>
      fileTask(state, {
        projectId: "missing",
        taskId: FILED.taskId,
        title: FILED.title,
        now: 2,
      }),
  },
  {
    label: "unfiling a task that is not filed",
    state: STATE,
    run: (state) => unfileTask(state, { taskId: "missing", now: 2 }),
  },
  {
    label: "renaming a task to its own title",
    state: STATE,
    run: (state) =>
      renameFiledTask(state, {
        taskId: FILED.taskId,
        title: FILED.title,
        now: 2,
      }),
  },
];

describe("project operations", () => {
  it("files a task in one project only, taking it out of the other", () => {
    const next = fileTask(STATE, {
      projectId: "b",
      taskId: FILED.taskId,
      title: "Moved",
      now: 2,
    });

    expect(next.projects[0].tasks).toEqual([]);
    expect(next.projects[1].tasks).toEqual([
      {
        taskId: FILED.taskId,
        title: "Moved",
        addedAt: 2,
        startedByMainChat: false,
      },
    ]);
    expect(next.projects.map((project) => project.updatedAt)).toEqual([2, 2]);
  });

  it("keeps who started a task when it moves to another project", () => {
    const state: ProjectsState = {
      projects: [
        projectFixture({
          id: "a",
          tasks: [{ ...FILED, startedByMainChat: true }],
        }),
        projectFixture({ id: "b" }),
      ],
    };

    const next = fileTask(state, {
      projectId: "b",
      taskId: FILED.taskId,
      title: "Moved",
      now: 2,
    });

    expect(next.projects[1].tasks).toEqual([
      expect.objectContaining({ startedByMainChat: true }),
    ]);
  });

  it("drops the main chat whose task leaves the project, and keeps it otherwise", () => {
    const mainChat = {
      taskId: FILED.taskId,
      chatId: "chat-main",
      hostId: "host-a",
      startedAt: 1,
    };
    const other = { ...FILED, taskId: "other" };
    const state: ProjectsState = {
      projects: [projectFixture({ id: "a", tasks: [FILED, other], mainChat })],
    };

    expect(
      unfileTask(state, { taskId: other.taskId, now: 2 }).projects[0].mainChat,
    ).toEqual(mainChat);
    expect(
      unfileTask(state, { taskId: FILED.taskId, now: 2 }).projects[0].mainChat,
    ).toBeNull();
  });

  it("only refreshes the title when a task is filed where it already is", () => {
    const next = fileTask(STATE, {
      projectId: "a",
      taskId: FILED.taskId,
      title: "Retitled",
      now: 2,
    });

    expect(next.projects[0].tasks).toEqual([
      {
        taskId: FILED.taskId,
        title: "Retitled",
        addedAt: FILED.addedAt,
        startedByMainChat: false,
      },
    ]);
    expect(next.projects[0].updatedAt).toBe(2);
    expect(next.projects[1]).toBe(STATE.projects[1]);
  });

  it.each(REFUSED)("refuses $label", ({ state, run }) => {
    expect(run(state)).toBe(state);
  });

  it("reorders, ignoring unknown ids and keeping unlisted projects in order at the end", () => {
    const state: ProjectsState = {
      projects: ["a", "b", "c", "d"].map((id) => projectFixture({ id })),
    };

    const next = reorderProjects(state, {
      projectIds: ["c", "missing", "a"],
    });

    expect(next.projects.map((project) => project.id)).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });

  it("sets defaults, and clears them when they choose nothing", () => {
    const set = setProjectDefaults(STATE, {
      projectId: "a",
      defaults: { ...WORKTREE_DEFAULTS, model: "opus" },
      now: 2,
    });

    expect(set.projects[0].defaults).toEqual({
      ...WORKTREE_DEFAULTS,
      model: "opus",
    });
    expect(set.projects[0].updatedAt).toBe(2);

    const cleared = setProjectDefaults(set, {
      projectId: "a",
      defaults: NO_DEFAULTS,
      now: 3,
    });

    expect(cleared.projects[0].defaults).toBeNull();
  });

  it("drops a removed folder's worktree default", () => {
    const set = setProjectDefaults(STATE, {
      projectId: "a",
      defaults: WORKTREE_DEFAULTS,
      now: 2,
    });

    const next = removeProjectFolder(set, {
      projectId: "a",
      hostId: "host-a",
      workspacePath: "/work/0",
      now: 3,
    });

    expect(next.projects[0].defaults).toBeNull();
  });

  it("keeps the source a note was created with when the note is edited", () => {
    const source = { taskId: "task-a", artifactTitle: "Spec" };
    const created = upsertProjectNote(STATE, { ...NOTE, source });

    const edited = upsertProjectNote(created, {
      ...NOTE,
      body: "Edited",
      source: null,
      now: 3,
    });

    expect(created.projects[0].notes[1].source).toEqual(source);
    expect(edited.projects[0].notes[1]).toMatchObject({
      body: "Edited",
      source,
    });
  });

  it.each(UNCHANGED)("returns the same state when $label", ({ state, run }) => {
    expect(run(state)).toBe(state);
  });
});

describe("a project's main chat", () => {
  const MAIN_CHAT = {
    taskId: "main-task",
    chatId: "chat-main",
    hostId: "host-a",
    startedAt: 7,
  };

  /** Project "a" with its main chat set, beside an empty "b". */
  function withMainChat(): ProjectsState {
    return setProjectMainChat(STATE, {
      projectId: "a",
      mainChat: MAIN_CHAT,
      title: "Main chat",
      now: 2,
    });
  }

  function mainChats(state: ProjectsState) {
    return state.projects.map((project) => project.mainChat);
  }

  it("is set with its task filed in the project, and replaced by the next one, whose task stays too", () => {
    const first = withMainChat();
    const next = {
      ...MAIN_CHAT,
      taskId: "next-task",
      chatId: "chat-next",
    };

    const second = setProjectMainChat(first, {
      projectId: "a",
      mainChat: next,
      title: "Main chat",
      now: 3,
    });

    expect(mainChats(first)).toEqual([MAIN_CHAT, null]);
    expect(mainChats(second)).toEqual([next, null]);
    expect(second.projects[0].tasks.map((task) => task.taskId)).toEqual([
      "filed",
      "main-task",
      "next-task",
    ]);
  });

  it.each([
    { name: "an unknown project", state: STATE, projectId: "gone" },
    {
      name: "a full project",
      state: {
        projects: [
          projectFixture({
            id: "a",
            tasks: taskFixtures(PROJECT_TASKS_MAX_COUNT),
          }),
        ],
      },
      projectId: "a",
    },
  ])("is not set on $name", ({ state, projectId }) => {
    expect(
      setProjectMainChat(state, {
        projectId,
        mainChat: MAIN_CHAT,
        title: "Main chat",
        now: 2,
      }),
    ).toBe(state);
  });

  it.each<{
    readonly name: string;
    readonly change: (state: ProjectsState) => ProjectsState;
  }>([
    {
      name: "its task moves to another project",
      change: (state) =>
        fileTask(state, {
          projectId: "b",
          taskId: "main-task",
          title: "Main chat",
          now: 3,
        }),
    },
    {
      name: "its task is unfiled",
      change: (state) => unfileTask(state, { taskId: "main-task", now: 3 }),
    },
    {
      name: "the project is deleted",
      change: (state) => deleteProject(state, { projectId: "a" }),
    },
  ])("is cleared when $name", ({ change }) => {
    const next = change(withMainChat());

    expect(mainChats(next).filter((mainChat) => mainChat !== null)).toEqual([]);
  });

  it("leaves who started a task unchanged when the task moves", () => {
    const state: ProjectsState = {
      projects: [
        projectFixture({
          id: "a",
          tasks: [{ ...FILED, startedByMainChat: true }],
        }),
        projectFixture({ id: "b" }),
      ],
    };

    const next = fileTask(state, {
      projectId: "b",
      taskId: "filed",
      title: "Filed",
      now: 3,
    });

    expect(next.projects[1].tasks).toEqual([
      { ...FILED, addedAt: 3, startedByMainChat: true },
    ]);
  });

  it.each([
    { name: "its task", chatId: null, hostId: null },
    { name: "that chat", chatId: "chat-main", hostId: null },
    { name: "its task on its host", chatId: null, hostId: "host-a" },
  ])(
    "is forgotten with $name, the task staying filed",
    ({ chatId, hostId }) => {
      const state = withMainChat();

      const next = forgetProjectMainChat(state, {
        taskId: "main-task",
        chatId,
        hostId,
        now: 3,
      });

      expect(mainChats(next)).toEqual([null, null]);
      expect(next.projects[0].tasks).toEqual(state.projects[0].tasks);
    },
  );

  it.each([
    { name: "another task", taskId: "filed", chatId: null, hostId: null },
    {
      name: "another chat of its task",
      taskId: "main-task",
      chatId: "chat-other",
      hostId: null,
    },
    {
      name: "its task on another host",
      taskId: "main-task",
      chatId: null,
      hostId: "host-b",
    },
  ])("is kept when $name is gone", ({ taskId, chatId, hostId }) => {
    const state = withMainChat();

    expect(
      forgetProjectMainChat(state, { taskId, chatId, hostId, now: 3 }),
    ).toBe(state);
  });

  it("stores whether its tasks start automatically", () => {
    const next = setProjectStartTasksAutomatically(STATE, {
      projectId: "a",
      startTasksAutomatically: false,
      now: 3,
    });

    expect(next.projects[0]).toMatchObject({
      startTasksAutomatically: false,
      updatedAt: 3,
    });
    expect(
      setProjectStartTasksAutomatically(next, {
        projectId: "a",
        startTasksAutomatically: false,
        now: 4,
      }),
    ).toBe(next);
  });
});
