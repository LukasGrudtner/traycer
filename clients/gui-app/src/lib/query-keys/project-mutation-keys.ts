export const projectMutationKeys = {
  saveArtifact: (epicId: string, artifactId: string) =>
    ["project.saveArtifact", epicId, artifactId] as const,
  exportProject: (projectId: string) => ["project.export", projectId] as const,
  startMainChat: (projectId: string) =>
    ["project.startMainChat", projectId] as const,
  startTask: (projectId: string) => ["project.startTask", projectId] as const,
  dismissTaskStart: (projectId: string) =>
    ["project.dismissTaskStart", projectId] as const,
};
