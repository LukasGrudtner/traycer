import { useState } from "react";
import { FolderPlus, X } from "lucide-react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { Button } from "@/components/ui/button";
import { useEffectiveHostId } from "@/hooks/host/use-effective-host-id";
import { useHostDirectoryList } from "@/hooks/host/use-host-directory-list-query";
import { useWorkspaceFolderActionsForClient } from "@/hooks/workspace/use-workspace-folder-actions";
import { useHostClient } from "@/lib/host";
import {
  PROJECT_FOLDERS_MAX_COUNT,
  projectFolderKey,
  type Project,
  type ProjectFolder,
} from "@/lib/projects/project-model";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

interface ComputerFolders {
  readonly hostId: string;
  readonly folders: readonly ProjectFolder[];
}

/** The folders by computer, in the order each computer first appears. */
function foldersByComputer(
  folders: readonly ProjectFolder[],
): readonly ComputerFolders[] {
  return [...new Set(folders.map((folder) => folder.hostId))].map((hostId) => ({
    hostId,
    folders: folders.filter((folder) => folder.hostId === hostId),
  }));
}

export function ProjectRepositoriesTab(props: { readonly project: Project }) {
  const { project } = props;
  const currentHostId = useEffectiveHostId();
  const folderActions = useWorkspaceFolderActionsForClient(useHostClient());
  const computers = useHostDirectoryList().data;
  const [refused, setRefused] = useState(false);
  const full = project.folders.length >= PROJECT_FOLDERS_MAX_COUNT;

  async function addFolders() {
    setRefused(false);
    const result = await folderActions.pickAndPrepareFolders(true);
    if (result === null) return;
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
    if (!saved) return;
    const stored = selectProject(useProjectsStore.getState(), project.id);
    if (stored === null) return;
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
  }

  return (
    <div className="space-y-4">
      {project.folders.length === 0 ? (
        <p className="text-ui-sm text-muted-foreground">No folders yet.</p>
      ) : null}
      {foldersByComputer(project.folders).map((group) => {
        const computer =
          computers?.find((entry) => entry.hostId === group.hostId)?.label ??
          (group.hostId === currentHostId
            ? "This computer"
            : "Another computer");
        return (
          <section key={group.hostId} aria-label={computer}>
            <h3 className="text-ui-xs font-medium text-muted-foreground">
              {computer}
            </h3>
            <ul>
              {group.folders.map((folder) => (
                <li
                  key={folder.workspacePath}
                  className="flex min-w-0 items-center gap-2 py-1"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-ui-sm">{folder.name}</p>
                    <p className="truncate text-ui-xs text-muted-foreground">
                      {folder.workspacePath}
                    </p>
                  </div>
                  {folder.repo === null ? null : (
                    <span className="shrink-0 text-ui-xs text-muted-foreground">
                      {folder.repo.owner}/{folder.repo.repo}
                    </span>
                  )}
                  {project.archived ? null : (
                    <Button
                      type="button"
                      variant="muted"
                      size="icon-xs"
                      aria-label={`Remove ${folder.name}`}
                      onClick={() => {
                        setRefused(false);
                        useProjectsStore.getState().removeProjectFolder({
                          projectId: project.id,
                          hostId: folder.hostId,
                          workspacePath: folder.workspacePath,
                          now: Date.now(),
                        });
                      }}
                    >
                      <X />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {project.archived ? null : (
        <div className="space-y-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={
              full || currentHostId === null || folderActions.isPreparing
            }
            onClick={() => void addFolders()}
          >
            {folderActions.isPreparing ? (
              <AgentSpinningDots
                className={undefined}
                testId={undefined}
                variant="dots"
              />
            ) : (
              <FolderPlus />
            )}
            Add folder
          </Button>
          {currentHostId === null ? (
            <p className="text-ui-xs text-muted-foreground">
              Connect to a computer to add folders.
            </p>
          ) : null}
          {full || refused ? (
            <p role="alert" className="text-ui-xs text-destructive">
              A project can have up to {PROJECT_FOLDERS_MAX_COUNT} folders.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
