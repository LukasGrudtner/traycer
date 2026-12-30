import type {
  Project,
  ProjectFolder,
  ProjectNote,
  ProjectTask,
} from "@/lib/projects/project-model";

export function projectFixture(overrides: Partial<Project>): Project {
  return {
    id: "project-a",
    name: "Project A",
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
    ...overrides,
  };
}

export function folderFixtures(count: number): readonly ProjectFolder[] {
  return Array.from({ length: count }, (_, index) => ({
    hostId: "host-a",
    workspacePath: `/work/${index}`,
    name: `folder ${index}`,
    repo: null,
  }));
}

export function noteFixtures(count: number): readonly ProjectNote[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `note-${index}`,
    title: `note ${index}`,
    body: "",
    includeInNewTasks: false,
    updatedAt: 1,
    source: null,
  }));
}

export function taskFixtures(count: number): readonly ProjectTask[] {
  return Array.from({ length: count }, (_, index) => ({
    taskId: `task-${index}`,
    title: `task ${index}`,
    addedAt: 1,
    startedByMainChat: false,
  }));
}
