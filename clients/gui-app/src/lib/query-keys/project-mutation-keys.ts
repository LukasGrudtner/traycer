export const projectMutationKeys = {
  saveArtifact: (epicId: string, artifactId: string) =>
    ["project.saveArtifact", epicId, artifactId] as const,
  exportProject: (projectId: string) => ["project.export", projectId] as const,
  startMainChat: (projectId: string) =>
    ["project.startMainChat", projectId] as const,
};
