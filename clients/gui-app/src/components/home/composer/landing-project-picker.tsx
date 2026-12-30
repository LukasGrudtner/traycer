import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useProjectContextHostSupport } from "@/components/home/composer/use-project-context-attachment";
import { useAddProjectFolders } from "@/components/projects/use-add-project-folders";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useComposerPlacement } from "@/hooks/host/use-composer-placement";
import { buildProjectContextFile } from "@/lib/projects/project-context-file";
import {
  PROJECT_FOLDERS_MAX_COUNT,
  projectRepositories,
  type Project,
} from "@/lib/projects/project-model";
import {
  landingDraftProjectBinding,
  useLandingDraftNamedHostId,
  useLandingDraftStore,
  type LandingDraftWorkspaceSnapshot,
} from "@/stores/home/landing-draft-store";
import {
  selectAddedProjectFolders,
  setLandingDraftProject,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectActiveProjects,
  selectProject,
  useProjectsStore,
  useProjectsWritable,
} from "@/stores/projects/projects-store";
import {
  selectWorkspaceFoldersBucket,
  useWorkspaceFoldersStore,
} from "@/stores/workspace/workspace-folders-store";

function useDraftProject(draftId: string): Project | null {
  const projectId = useLandingDraftStore(
    (state) => landingDraftProjectBinding(state, draftId)?.projectId ?? null,
  );
  return useProjectsStore((state) =>
    projectId === null ? null : selectProject(state, projectId),
  );
}

/** The composer's project chip: which project the new task is for. */
export function LandingProjectPicker(props: {
  readonly draftId: string;
  readonly disabled: boolean;
}): ReactNode {
  const { draftId } = props;
  const projects = useProjectsStore(selectActiveProjects);
  const project = useDraftProject(draftId);
  const writable = useProjectsWritable();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant={project === null ? "muted" : "outline-current"}
          size="sm"
          className="min-w-0 max-w-44 shrink"
          disabled={props.disabled || !writable}
          data-testid="landing-project-chip"
        >
          {project === null ? (
            <span className="truncate">No project</span>
          ) : (
            <>
              <OrganizationDot color={project.color} />
              <span className="truncate">{project.name}</span>
            </>
          )}
          <ChevronDown aria-hidden data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-48 max-w-xs">
        <DropdownMenuRadioGroup
          value={project?.id ?? ""}
          onValueChange={(value) => {
            setLandingDraftProject(draftId, value === "" ? null : value);
          }}
        >
          {projects.map((entry) => (
            <DropdownMenuRadioItem key={entry.id} value={entry.id}>
              <OrganizationDot color={entry.color} />
              <span className="truncate">{entry.name}</span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value="">No project</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            useProjectSurfaceStore.getState().openCreateProject({
              fileTaskId: null,
              fileTaskTitle: null,
              bindDraftId: draftId,
            });
          }}
        >
          New project…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The line under the composer's controls: that the project's knowledge cannot
 * reach the computer picked, or, with no project chosen, the one project the
 * selected folders point at.
 */
export function LandingProjectNotice(props: {
  readonly draftId: string;
}): ReactNode {
  const { draftId } = props;
  const projects = useProjectsStore(selectActiveProjects);
  const project = useDraftProject(draftId);
  if (project !== null) {
    return (
      <>
        <MissingFolderLine draftId={draftId} project={project} />
        <UnappliedDefaultsLine draftId={draftId} project={project} />
        <UnsupportedComputerLine draftId={draftId} project={project} />
      </>
    );
  }
  if (projects.length === 0) return null;
  return <ProjectSuggestion draftId={draftId} projects={projects} />;
}

const UNAPPLIED_DEFAULTS_TEXT = {
  unavailable:
    "This project's default model isn't available on this computer. Your usual choice is selected.",
  unread:
    "This project's defaults couldn't be applied. Your usual choice is selected.",
};

function UnappliedDefaultsLine(props: {
  readonly draftId: string;
  readonly project: Project;
}): ReactNode {
  const reason = useLandingProjectStore((state) => {
    const notice = state.noticeByDraftId[props.draftId];
    return notice?.projectId === props.project.id ? notice.reason : null;
  });
  if (reason === null) return null;
  return (
    <p role="status" className="col-span-full text-ui-xs text-muted-foreground">
      {UNAPPLIED_DEFAULTS_TEXT[reason]}
    </p>
  );
}

function UnsupportedComputerLine(props: {
  readonly draftId: string;
  readonly project: Project;
}): ReactNode {
  const namedHostId = useLandingDraftNamedHostId(props.draftId);
  const hostId = useComposerPlacement(namedHostId, props.draftId).target
    .resolvedHostId;
  const support = useProjectContextHostSupport(hostId);
  if (support !== "outdated" || buildProjectContextFile(props.project) === null)
    return null;
  return (
    <p className="col-span-full text-ui-xs text-muted-foreground">
      This project's knowledge can't be sent to this computer until its host is
      updated.
    </p>
  );
}

/** That the project has no folder here for the task to work in. */
function MissingFolderLine(props: {
  readonly draftId: string;
  readonly project: Project;
}): ReactNode {
  const { draftId, project } = props;
  const namedHostId = useLandingDraftNamedHostId(draftId);
  const { resolvedHostId, hostLabel, client } = useComposerPlacement(
    namedHostId,
    draftId,
  ).target;
  const { addFolders, isPreparing, refused } = useAddProjectFolders(
    project,
    client,
  );
  const draftWorkspace = useLandingDraftStore(
    (state) =>
      state.drafts.find((draft) => draft.id === draftId)?.workspace ?? null,
  );
  const remembered = useWorkspaceFoldersStore((state) =>
    selectWorkspaceFoldersBucket(state, resolvedHostId),
  );
  if (resolvedHostId === null) return null;
  const present = project.folders.some(
    (folder) => folder.hostId === resolvedHostId,
  );
  if (present) return null;
  const repoless = (draftWorkspace ?? remembered).folders.length === 0;

  async function add() {
    const hostId = await addFolders();
    if (hostId === null) return;
    selectAddedProjectFolders(draftId, project.id, hostId);
  }

  return (
    <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2">
      <p role="status" className="text-ui-xs text-muted-foreground">
        {project.name} has no folder on {hostLabel}.
        {repoless ? " This task would start without a repo." : null}
      </p>
      <Button
        type="button"
        variant="link"
        size="inline-xs"
        disabled={
          isPreparing || project.folders.length >= PROJECT_FOLDERS_MAX_COUNT
        }
        onClick={() => void add()}
      >
        Add folder to project
      </Button>
      {refused || project.folders.length >= PROJECT_FOLDERS_MAX_COUNT ? (
        <p role="alert" className="text-ui-xs text-destructive">
          A project can have up to {PROJECT_FOLDERS_MAX_COUNT} folders.
        </p>
      ) : null}
    </div>
  );
}

function ProjectSuggestion(props: {
  readonly draftId: string;
  readonly projects: ReadonlyArray<Project>;
}): ReactNode {
  const { draftId } = props;
  const namedHostId = useLandingDraftNamedHostId(draftId);
  const hostId = useComposerPlacement(namedHostId, draftId).target
    .resolvedHostId;
  const draftWorkspace = useLandingDraftStore(
    (state) =>
      state.drafts.find((draft) => draft.id === draftId)?.workspace ?? null,
  );
  const remembered = useWorkspaceFoldersStore((state) =>
    selectWorkspaceFoldersBucket(state, hostId),
  );
  if (hostId === null) return null;
  // A draft keeps its own folders; a page with none yet shows the remembered ones.
  const match = suggestedProject(
    props.projects,
    hostId,
    draftWorkspace ?? remembered,
  );
  if (match === null) return null;
  return (
    <div className="col-span-full flex min-w-0">
      <Button
        type="button"
        variant="link"
        size="inline-xs"
        className="min-w-0"
        onClick={() => {
          setLandingDraftProject(draftId, match.id);
        }}
      >
        <span className="truncate">Add to {match.name}?</span>
      </Button>
    </div>
  );
}

/** The project the selected folders belong to, when they point at only one. */
function suggestedProject(
  projects: ReadonlyArray<Project>,
  hostId: string,
  workspace: Pick<
    LandingDraftWorkspaceSnapshot,
    "folders" | "folderInfoByPath"
  >,
): Project | null {
  const matches = projects.filter((project) => {
    const repositories = projectRepositories(project);
    return workspace.folders.some((path) => {
      const repo = Object.hasOwn(workspace.folderInfoByPath, path)
        ? workspace.folderInfoByPath[path].repoIdentifier
        : null;
      return (
        project.folders.some(
          (folder) => folder.hostId === hostId && folder.workspacePath === path,
        ) ||
        (repo !== null &&
          repositories.some(
            (entry) => entry.owner === repo.owner && entry.repo === repo.repo,
          ))
      );
    });
  });
  return matches.length === 1 ? matches[0] : null;
}
