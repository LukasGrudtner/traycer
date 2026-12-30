import { useState } from "react";
import {
  useWorkspaceFolderActionsForClient,
  type WorkspaceFolderActions,
} from "@/hooks/workspace/use-workspace-folder-actions";
import { projectFolderKey, type Project } from "@/lib/projects/project-model";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

export interface AddProjectFolders {
  /** Resolves to the computer they were chosen on, or `null` if none was. */
  readonly addFolders: () => Promise<string | null>;
  readonly isPreparing: boolean;
  /** The last choice held a folder the project had no room for. */
  readonly refused: boolean;
  readonly clearRefused: () => void;
}

/** Adds folders chosen on `client`'s computer to the project. */
export function useAddProjectFolders(
  project: Project,
  client: Parameters<typeof useWorkspaceFolderActionsForClient>[0],
): AddProjectFolders {
  const folderActions: WorkspaceFolderActions =
    useWorkspaceFolderActionsForClient(client);
  const [refused, setRefused] = useState(false);

  async function addFolders(): Promise<string | null> {
    setRefused(false);
    const result = await folderActions.pickAndPrepareFolders(true);
    if (result === null) return null;
    const folders = result.folders.map((folder) => ({
      hostId: result.hostId,
      workspacePath: folder.workspacePath,
      name: folder.workspaceName,
      repo: folder.repoIdentifier,
    }));
    const saved = useProjectsStore.getState().addProjectFolders({
      projectId: project.id,
      folders,
      now: Date.now(),
    });
    if (!saved) return null;
    const stored = selectProject(useProjectsStore.getState(), project.id);
    if (stored === null) return null;
    const kept = new Set(
      stored.folders.map((folder) =>
        projectFolderKey(folder.hostId, folder.workspacePath),
      ),
    );
    setRefused(
      folders.some(
        (folder) =>
          !kept.has(projectFolderKey(folder.hostId, folder.workspacePath)),
      ),
    );
    return result.hostId;
  }

  return {
    addFolders,
    isPreparing: folderActions.isPreparing,
    refused,
    clearRefused: () => setRefused(false),
  };
}
