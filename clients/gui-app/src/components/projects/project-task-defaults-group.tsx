import { useMemo, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { toSelectablePermissionMode } from "@traycer/protocol/persistence/epic/foundation";
import type { WorktreeFolderIntent } from "@traycer/protocol/host/worktree-schemas";
import { FolderBranchControl } from "@/components/home/host-workspace-selector/folder-branch-control";
import { FolderLocationControl } from "@/components/home/host-workspace-selector/folder-location-control";
import {
  locationSelectionChanges,
  workspaceRunBranchLabel,
  type WorkspaceRunItem,
  type WorkspaceRunMode,
} from "@/components/home/host-workspace-selector/workspace-run-item";
import { HarnessIcon } from "@/components/home/pickers/harness-icon";
import { PermissionsPicker } from "@/components/home/pickers/permissions-picker";
import { harnessLabel } from "@/components/settings/panels/fallback/fallback-harness-label";
import { RoutingModelPicker } from "@/components/settings/model-routing/routing-model-picker";
import { useProviderModels } from "@/components/settings/model-routing/use-provider-models";
import { MutedAgentSpinner } from "@/components/ui/agent-spinning-dots";
import { Button } from "@/components/ui/button";
import { useEffectiveHostId } from "@/hooks/host/use-effective-host-id";
import { useHostClientForHostId } from "@/hooks/host/use-host-client-for-host-id";
import { useWorktreeListByWorkspacePathsForClient } from "@/hooks/worktree/use-worktree-list-by-workspace-paths-query";
import { useHostClient } from "@/lib/host";
import {
  projectFolderKey,
  type Project,
  type ProjectFolder,
  type ProjectTaskDefaults,
} from "@/lib/projects/project-model";
import { newWorktreeSource } from "@/lib/projects/project-folder-choice";
import { buildDefaultBranchByPath } from "@/lib/worktree/default-branch-name";
import {
  defaultFolderIntent,
  mainCheckoutHasCommit,
} from "@/lib/worktree/worktree-intent-seeding";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

const NO_DEFAULTS: ProjectTaskDefaults = {
  harnessId: null,
  model: null,
  reasoningEffort: null,
  permissionMode: null,
  worktreeByFolderKey: {},
};
const NO_UNCOMMITTED: ReadonlyMap<string, number> = new Map();

type ChangeDefaults = (
  change: (current: ProjectTaskDefaults) => ProjectTaskDefaults | null,
) => void;

/** What a new task in the project starts with. Each choice saves as made. */
export function ProjectTaskDefaultsGroup(props: {
  readonly project: Project;
}): ReactNode {
  const { project } = props;
  const { defaults, archived: readOnly } = project;
  const change: ChangeDefaults = (next) => {
    const current = selectProject(useProjectsStore.getState(), project.id);
    if (current === null) return;
    useProjectsStore.getState().setProjectDefaults({
      projectId: project.id,
      defaults: next(current.defaults ?? NO_DEFAULTS),
      now: Date.now(),
    });
  };

  return (
    <section
      aria-label="New task defaults"
      className="space-y-3 border-t border-border/60 pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-ui-sm font-medium">New task defaults</h3>
        {readOnly || defaults === null ? null : (
          <Button
            type="button"
            variant="link"
            size="inline-xs"
            onClick={() => change(() => null)}
          >
            Reset all
          </Button>
        )}
      </div>
      <DefaultRow label="Agent and model" note={null}>
        <ModelDefault defaults={defaults} readOnly={readOnly} change={change} />
      </DefaultRow>
      <DefaultRow label="Permission mode" note={null}>
        <PermissionDefault
          defaults={defaults}
          readOnly={readOnly}
          change={change}
        />
      </DefaultRow>
      {project.folders.map((folder) => {
        const key = projectFolderKey(folder.hostId, folder.workspacePath);
        return (
          <FolderDefault
            key={key}
            folder={folder}
            choice={
              defaults !== null &&
              Object.hasOwn(defaults.worktreeByFolderKey, key)
                ? defaults.worktreeByFolderKey[key]
                : null
            }
            readOnly={readOnly}
            onChoose={(intent) =>
              change((current) => ({
                ...current,
                worktreeByFolderKey: {
                  ...current.worktreeByFolderKey,
                  [key]: intent,
                },
              }))
            }
          />
        );
      })}
    </section>
  );
}

function DefaultRow(props: {
  readonly label: string;
  readonly note: string | null;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div role="group" aria-label={props.label} className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate text-ui-sm">{props.label}</span>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {props.children}
        </div>
      </div>
      {props.note === null ? null : (
        <p className="text-ui-xs text-muted-foreground">{props.note}</p>
      )}
    </div>
  );
}

/** A setting the project leaves unchosen, naming what a task then takes. */
function Unchosen(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onChoose: () => void;
}): ReactNode {
  return (
    <>
      <span className="text-ui-sm text-muted-foreground">{props.label}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={props.disabled}
        onClick={props.onChoose}
      >
        Choose
      </Button>
    </>
  );
}

function ModelDefault(props: {
  readonly defaults: ProjectTaskDefaults | null;
  readonly readOnly: boolean;
  readonly change: ChangeDefaults;
}): ReactNode {
  const { defaults } = props;
  const hostId = useEffectiveHostId();
  const hostClient = useHostClient();
  const client = hostId === null ? null : hostClient;
  const harnessId = defaults?.harnessId ?? null;
  const model = defaults?.model ?? null;
  const value =
    harnessId === null || model === null
      ? null
      : {
          harnessId,
          modelFamily: model,
          reasoningEffort: defaults?.reasoningEffort ?? null,
        };
  const listed = useProviderModels(
    client,
    harnessId ?? "claude",
    value !== null,
  ).models.find((entry) => entry.slug === model);
  const effort = listed?.supportedReasoningEfforts.find(
    (entry) => entry.id === value?.reasoningEffort,
  );
  return (
    <RoutingModelPicker
      client={client}
      tabs="model-only"
      value={value}
      onCommit={(candidate) =>
        props.change((current) => ({
          ...current,
          harnessId: candidate.harnessId,
          model: candidate.modelFamily,
          reasoningEffort: candidate.reasoningEffort,
        }))
      }
      trigger={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.readOnly}
        >
          {value === null ? (
            "Last used"
          ) : (
            <>
              <HarnessIcon harnessId={value.harnessId} className={undefined} />
              <span className="sr-only">{harnessLabel(value.harnessId)}</span>
              <span className="truncate">
                {listed?.label ?? value.modelFamily}
                {effort === undefined ? null : ` · ${effort.label}`}
              </span>
            </>
          )}
          <ChevronDown aria-hidden />
        </Button>
      }
    />
  );
}

function PermissionDefault(props: {
  readonly defaults: ProjectTaskDefaults | null;
  readonly readOnly: boolean;
  readonly change: ChangeDefaults;
}): ReactNode {
  const appDefault = useSettingsStore((state) => state.defaultPermission);
  const mode = props.defaults?.permissionMode ?? null;
  const save = (permissionMode: ProjectTaskDefaults["permissionMode"]): void =>
    props.change((current) => ({ ...current, permissionMode }));
  if (mode === null) {
    return (
      <Unchosen
        label="Last used"
        disabled={props.readOnly}
        onChoose={() => save(appDefault)}
      />
    );
  }
  return (
    <PermissionsPicker
      value={toSelectablePermissionMode(mode)}
      disabled={props.readOnly}
      onChange={save}
      // As in Settings > Permissions: no harness, turn or computer in scope.
      supportedPermissionModes={null}
      harnessLabel={null}
      catalogSupportedModes={null}
      hostKnowsAutoMode={null}
      turnActive={false}
      judgeBilling={null}
      closeFocus="trigger"
      interactive={false}
      onOpenPermissionSettings={null}
    />
  );
}

/** The composer's folder controls, on the computer that holds the folder. */
function FolderDefault(props: {
  readonly folder: ProjectFolder;
  readonly choice: WorktreeFolderIntent | null;
  readonly readOnly: boolean;
  readonly onChoose: (intent: WorktreeFolderIntent) => void;
}): ReactNode {
  const { folder, choice, readOnly, onChoose } = props;
  const { workspacePath } = folder;
  const client = useHostClientForHostId(folder.hostId);
  const workspacePaths = useMemo(() => [workspacePath], [workspacePath]);
  const query = useWorktreeListByWorkspacePathsForClient(client, {
    workspacePaths,
    enabled: true,
  });
  const summary =
    query.data?.workspaces.find(
      (entry) =>
        entry.workspacePath === workspacePath && entry.resolvedAt !== null,
    ) ?? null;
  const prefix = useSettingsStore((state) => state.worktreeBranchPrefix);
  // Only shapes the choice: each task's branch is named when it is drafted.
  const branchName = useMemo(
    () =>
      summary === null
        ? ""
        : buildDefaultBranchByPath([summary], false, prefix)[
            summary.workspacePath
          ].name,
    [summary, prefix],
  );
  const newBranchSource =
    choice?.kind === "worktree" && choice.branch.type === "new"
      ? choice.branch.source
      : null;

  let control: ReactNode;
  if (summary !== null) {
    control = (
      <FolderChoice
        item={folderItem({
          folder,
          summary,
          client,
          choice,
          branchName,
          onChoose,
        })}
        chosen={choice !== null}
        readOnly={readOnly}
      />
    );
  } else if (query.isFetching) {
    control = <MutedAgentSpinner />;
  } else {
    control = (
      <span className="text-ui-sm text-muted-foreground">
        Folder not available
      </span>
    );
  }

  return (
    <DefaultRow
      label={folder.name}
      note={
        newBranchSource === null
          ? null
          : `New branch from ${newBranchSource}. Each new task gets its own branch name.`
      }
    >
      {control}
    </DefaultRow>
  );
}

function FolderChoice(props: {
  readonly item: WorkspaceRunItem;
  readonly chosen: boolean;
  readonly readOnly: boolean;
}): ReactNode {
  const { item, chosen, readOnly } = props;
  if (!chosen) {
    const source =
      item.isGitRepo && item.summary !== null
        ? newWorktreeSource(item.summary)
        : null;
    return (
      <Unchosen
        label={source === null ? "Last used" : `New worktree from ${source}`}
        disabled={readOnly}
        onChoose={() =>
          item.onSelectMode(item.isGitRepo ? "worktree" : "local")
        }
      />
    );
  }
  return (
    <>
      <FolderLocationControl
        item={item}
        uncommittedByPath={NO_UNCOMMITTED}
        boundaryEl={null}
        readOnly={readOnly}
      />
      <FolderBranchControl item={item} boundaryEl={null} readOnly={readOnly} />
    </>
  );
}

function folderItem(input: {
  readonly folder: ProjectFolder;
  readonly summary: NonNullable<WorkspaceRunItem["summary"]>;
  readonly client: WorkspaceRunItem["hostClient"];
  readonly choice: WorktreeFolderIntent | null;
  readonly branchName: string;
  readonly onChoose: (intent: WorktreeFolderIntent) => void;
}): WorkspaceRunItem {
  const { folder, summary, client, choice, branchName, onChoose } = input;
  const { workspacePath } = folder;
  const { repoIdentifier, isGitRepo } = summary;
  const currentBranch =
    summary.worktrees.find((entry) => entry.isMain)?.branch ??
    summary.mainBranch;
  const mode: WorkspaceRunMode =
    choice === null || choice.kind === "local" ? "local" : "worktree";
  return {
    key: workspacePath,
    displayName: folder.name,
    displayPath: workspacePath,
    unresolved: false,
    metadataPending: false,
    missing: false,
    isGitRepo,
    mode,
    // A new branch's stored name is never reused, so it is not shown.
    branchLabel:
      choice?.kind === "worktree" && choice.branch.type === "new"
        ? "New branch"
        : workspaceRunBranchLabel({
            mode,
            currentBranch,
            currentIntent: choice,
            diskWorktrees: summary.worktrees.filter((entry) => !entry.isMain),
          }),
    summary,
    currentIntent: choice,
    defaultNewBranchName: branchName,
    branchPrefixWarning: null,
    repoIdentifier,
    isPrimary: false,
    canChangePrimary: false,
    makePrimaryDisabled: true,
    makePrimaryDisabledReason: null,
    hostClient: client,
    modeDisabled: false,
    modeDisabledReason: null,
    removeDisabled: true,
    removeDisabledReason: null,
    removePending: false,
    onSelectMode: (next) => {
      if (choice !== null && !locationSelectionChanges(next, choice, mode)) {
        return;
      }
      onChoose(
        next === "local"
          ? { kind: "local", workspacePath, repoIdentifier, isPrimary: false }
          : defaultFolderIntent({
              workspacePath,
              repoIdentifier,
              isPrimary: false,
              isGitRepo,
              hasCommit: mainCheckoutHasCommit(summary),
              currentBranch: newWorktreeSource(summary),
              defaultNewBranchName: branchName,
            }),
      );
    },
    onEmit: onChoose,
    onLocate: null,
    onMakePrimary: () => undefined,
    onRemove: null,
  };
}
