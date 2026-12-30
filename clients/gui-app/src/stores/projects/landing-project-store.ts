import { create } from "zustand";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { contextFileHashIn } from "@/lib/projects/project-context-file";
import { projectContextNameIn } from "@/lib/composer/added-blocks";
import { readComposerHostIdSnapshot } from "@/lib/composer/composer-host-snapshot";
import { buildChatRunSettings } from "@/lib/composer/chat-run-settings";
import { accountPreferencesServedByMainProcess } from "@/lib/persist/preference-storage";
import {
  bindingWithoutProject,
  NOTHING_PICKED,
  type AppliedProjectDefaults,
  type LandingProjectBinding,
  type LandingProjectContext,
  type ProjectPickedFields,
} from "@/lib/projects/landing-project-binding";
import { projectFolderKey, type Project } from "@/lib/projects/project-model";
import {
  agentMemoryWrites,
  blankAppliedDefaults,
  lastUsedRunSettings,
  withoutProjectValues,
} from "@/lib/projects/project-run-defaults";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import {
  selectLandingDraftRunSelection,
  useComposerRunSettingsStore,
} from "@/stores/composer/composer-run-settings-store";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
  type LandingDraftTab,
} from "@/stores/home/landing-draft-store";
import {
  projectsWritable,
  selectActiveTaskProject,
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";
import type { WorkspaceFolderInfo } from "@/stores/workspace/workspace-folders-store";
import {
  readStagedWorktreeIntent,
  useWorktreeIntentStagingStore,
  type WorktreeStagingKey,
} from "@/stores/worktree/worktree-intent-staging-store";

const FILED_TITLE_MAX_LENGTH = 120;

/** A task being created, to be filed once its host has it. */
interface HeldFiling {
  readonly projectId: string;
  readonly title: string;
  /** The host has the task; it waits only for the projects to take a change. */
  readonly created: boolean;
}

/** Why a project's defaults are not on a draft, for its composer to say. */
interface ProjectDefaultsNotice {
  readonly projectId: string;
  /** The computer lacks the default model, or could not be asked. */
  readonly reason: "unavailable" | "unread";
}

interface AwaitedFolders {
  readonly projectId: string;
  /** Whether they take the place of folders the draft starts with. */
  readonly replace: boolean;
}

interface LandingProjectState {
  /**
   * Keyed by task id. In memory only: a task not filed by the time of a reload
   * is not filed. A create that fails leaves its entry unused.
   */
  readonly filingByEpicId: Readonly<Partial<Record<string, HeldFiling>>>;
  /** The project whose defaults a draft's composer has yet to apply. */
  readonly queuedDefaultsByDraftId: Readonly<Partial<Record<string, string>>>;
  /** A project picked where there is no draft yet to take its folders. */
  readonly awaitingFoldersByDraftId: Readonly<
    Partial<Record<string, AwaitedFolders>>
  >;
  readonly noticeByDraftId: Readonly<
    Partial<Record<string, ProjectDefaultsNotice>>
  >;
}

export const useLandingProjectStore = create<LandingProjectState>()(() => ({
  filingByEpicId: {},
  queuedDefaultsByDraftId: {},
  awaitingFoldersByDraftId: {},
  noticeByDraftId: {},
}));

/** Picks the project a draft is for, or with `null` none. */
export function setLandingDraftProject(
  draftId: string,
  projectId: string | null,
): void {
  const binding = currentBinding(draftId);
  const previousProjectId = binding?.projectId ?? null;
  if (projectId === previousProjectId) return;
  const picked = binding?.picked ?? NOTHING_PICKED;
  const context = binding?.context ?? null;
  revertProjectValues(draftId, null);
  saveBinding(
    draftId,
    projectId === null
      ? bindingWithoutProject(picked, context)
      : { projectId, includeContext: true, context, applied: null, picked },
  );
  bindProjectFolders(draftId, previousProjectId, projectId);
  queueProjectDefaults(draftId, projectId);
  chooseProjectFoldersAgain(draftId, projectId);
}

/**
 * Puts a draft in the project as the project's own "+" does: with its folders
 * on this computer, in place of the draft's. What is written in it stays.
 */
export function putLandingDraftInProject(
  draftId: string,
  projectId: string,
): void {
  // A draft already in it takes the defaults as the project has them now.
  if (currentBinding(draftId)?.projectId === projectId) {
    reapplyLandingDraftDefaults(draftId);
  } else {
    setLandingDraftProject(draftId, projectId);
  }
  const project = selectProject(useProjectsStore.getState(), projectId);
  if (project === null) return;
  const draft = landingDraft(draftId);
  const hostId =
    draft === undefined
      ? readComposerHostIdSnapshot(draftId)
      : draftHostId(draft);
  if (hostId === null) return;
  if (draft !== undefined) {
    selectProjectFolders(draftId, project, hostId);
    return;
  }
  if (projectFoldersOn(project, hostId).length === 0) return;
  awaitFolders(draftId, { projectId, replace: true });
}

/**
 * Selects the project's folders on the draft, or on the draft a page is about to
 * make, once they were added to the project from it.
 */
export function selectAddedProjectFolders(
  draftId: string,
  projectId: string,
  hostId: string,
): void {
  const project = selectProject(useProjectsStore.getState(), projectId);
  if (project === null) return;
  const draft = landingDraft(draftId);
  if (draft === undefined) {
    awaitFolders(draftId, { projectId, replace: true });
    return;
  }
  // Folders the person put there stay beside the ones they just chose.
  if (keepsOwnFolders(draft)) {
    useLandingDraftStore
      .getState()
      .addDraftResolvedFolders(draftId, projectFoldersOn(project, hostId));
  } else {
    selectProjectFolders(draftId, project, hostId);
  }
  // A choice staged before the folder was the project's is not the person's.
  unstageProjectFolders(draftId, project);
}

/**
 * Applies the project's defaults as they are now to a draft that is already
 * for it.
 */
function reapplyLandingDraftDefaults(draftId: string): void {
  const binding = currentBinding(draftId);
  if (binding === null || binding.projectId === null) return;
  revertProjectValues(draftId, null);
  saveBinding(draftId, { ...binding, includeContext: true, applied: null });
  queueProjectDefaults(draftId, binding.projectId);
  chooseProjectFoldersAgain(draftId, binding.projectId);
}

/**
 * Reads the project's defaults again on the computer the draft moved to, over
 * nothing the person picked.
 */
export function reevaluateProjectDefaults(
  draftId: string,
  hostId: string,
): void {
  const binding = currentBinding(draftId);
  if (binding === null || binding.projectId === null) return;
  const { applied } = binding;
  if (applied === null) return;
  revertProjectValues(draftId, hostId);
  recordLandingDraftApplied(
    draftId,
    blankAppliedDefaults(hostId, applied, null),
  );
  queueProjectDefaults(draftId, binding.projectId);
}

/**
 * A message handed back as a draft of its own left the task it was for. Where
 * it carried that task's project context, the draft takes the project, so it
 * is filed there and sends the context as it is by then.
 */
export function bindReturnedDraftToTaskProject(
  draftId: string | null,
  taskId: string,
  sent: JsonContent,
): void {
  if (draftId === null) return;
  const hash = contextFileHashIn(sent);
  if (hash === null && projectContextNameIn(sent) === null) return;
  const project = selectActiveTaskProject(useProjectsStore.getState(), taskId);
  const binding = currentBinding(draftId);
  // A project the draft already has is the person's.
  if (project === null || (binding?.projectId ?? null) !== null) return;
  saveBinding(draftId, {
    projectId: project.id,
    includeContext: true,
    context: hash === null ? null : { projectId: project.id, hash },
    applied: null,
    picked: binding?.picked ?? NOTHING_PICKED,
  });
}

/** What the project's defaults put on the draft, if anything. */
export function landingDraftAppliedDefaults(
  draftId: string | null,
): AppliedProjectDefaults | null {
  return (
    landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
      ?.applied ?? null
  );
}

export function recordLandingDraftApplied(
  draftId: string,
  applied: AppliedProjectDefaults,
): void {
  const binding = currentBinding(draftId);
  if (binding === null) return;
  saveBinding(draftId, { ...binding, applied });
}

/** A pick by the person: no default still to be applied may write over it. */
export function noteProjectDraftPick(
  draftId: string,
  pick: Partial<ChatRunSettings>,
): void {
  settleProjectDefaults(draftId, null);
  recordDraftPick(draftId, (picked) => ({
    ...picked,
    model:
      picked.model || pick.harnessId !== undefined || pick.model !== undefined,
    reasoningEffort:
      picked.reasoningEffort || pick.reasoningEffort !== undefined,
    permissionMode: picked.permissionMode || pick.permissionMode !== undefined,
  }));
}

/** The person chose how a folder is worked in: a project's default leaves it. */
export function noteProjectFolderPick(
  draftId: string,
  hostId: string,
  workspacePath: string,
): void {
  const key = projectFolderKey(hostId, workspacePath);
  recordDraftPick(draftId, (picked) =>
    picked.folders.includes(key)
      ? picked
      : { ...picked, folders: [...picked.folders, key] },
  );
}

/**
 * The person added or removed a folder, in a draft or a page yet to have one;
 * `null` away from the Start page, where nothing is noted.
 */
export function noteProjectFolderListPick(draftId: string | null): void {
  if (draftId === null) return;
  recordDraftPick(draftId, (picked) => ({ ...picked, folderList: true }));
}

/**
 * Whether the draft holds a list the person made on `hostId`, so naming that
 * computer again moves nothing.
 */
export function keepsLandingDraftFolderList(
  draftId: string,
  hostId: string,
): boolean {
  const draft = landingDraft(draftId);
  if (draft === undefined || !keepsOwnFolders(draft)) return false;
  const { folders, folderInfoByPath } = draft.workspace;
  return folders.every((path) => folderInfoByPath[path].hostId === hostId);
}

/**
 * Gives a draft the folders the computer remembers, then its project's folders
 * there, unless the person changed the list.
 */
export function restoreLandingDraftFolders(
  draftId: string,
  hostId: string | null,
): void {
  useLandingDraftStore.getState().restoreDraftWorkspaceForHost(draftId, hostId);
  const binding = currentBinding(draftId);
  if (binding === null || binding.projectId === null || hostId === null) return;
  if (binding.picked.folderList) return;
  const project = selectProject(useProjectsStore.getState(), binding.projectId);
  if (project !== null) selectProjectFolders(draftId, project, hostId);
}

/**
 * {@link restoreLandingDraftFolders} for a draft moved to another computer:
 * what the person added or removed was the last one's.
 */
export function moveLandingDraftFolders(draftId: string, hostId: string): void {
  if (currentBinding(draftId)?.picked.folderList === true) {
    recordDraftPick(draftId, (picked) => ({ ...picked, folderList: false }));
  }
  restoreLandingDraftFolders(draftId, hostId);
}

function recordDraftPick(
  draftId: string,
  add: (picked: ProjectPickedFields) => ProjectPickedFields,
): void {
  const binding = currentBinding(draftId);
  const picked = add(binding?.picked ?? NOTHING_PICKED);
  saveBinding(
    draftId,
    binding === null
      ? bindingWithoutProject(picked, null)
      : { ...binding, picked },
  );
}

/** What an ordinary new task starts with on the computer. */
function ordinaryRunSettings(
  hostId: string,
  replaced: ChatRunSettings | null,
): ChatRunSettings {
  const remembered = useComposerRunSettingsStore
    .getState()
    .getGlobalRunSettings(hostId);
  if (remembered !== null) return { ...remembered, ultracode: false };
  const settings = useSettingsStore.getState();
  const fallback = buildChatRunSettings({
    selection: settings.defaultSelection,
    permission: settings.defaultPermission,
    reasoning: settings.defaultReasoning,
    serviceTier: settings.defaultServiceTier,
    ultracode: false,
  });
  // The app's default can name no model; only the composer resolves one.
  return fallback.model.length === 0 && replaced !== null ? replaced : fallback;
}

/** The run settings stored for the draft, and whether it follows the default. */
function draftRunSelection(draft: LandingDraftTab): {
  readonly settings: ChatRunSettings;
  readonly followsDefault: boolean;
} | null {
  if (accountPreferencesServedByMainProcess()) {
    return selectLandingDraftRunSelection(
      useComposerRunSettingsStore.getState(),
      draft.runSettingsKey ?? draft.id,
    );
  }
  return draft.settings === null
    ? null
    : {
        settings: draft.settings,
        followsDefault: draft.accountFollowsDefault,
      };
}

/**
 * Takes what the project wrote off the draft, leaving what was changed since.
 * `hostId` is the computer to take ordinary values from, or the draft's.
 */
function revertProjectValues(draftId: string, hostId: string | null): void {
  const store = useLandingDraftStore.getState();
  const draft = store.drafts.find((entry) => entry.id === draftId);
  const applied = landingDraftAppliedDefaults(draftId);
  if (draft === undefined || applied === null) return;
  const selection = draftRunSelection(draft);
  if (selection === null) return;
  const next = withoutProjectValues(
    selection.settings,
    applied,
    ordinaryRunSettings(
      hostId ?? draftHostId(draft) ?? applied.hostId,
      applied.replaced,
    ),
  );
  // Settings are stored with a model.
  if (next.model.length === 0) return;
  store.setDraftRunSelection(
    draftId,
    next,
    next.harnessId === selection.settings.harnessId
      ? selection.followsDefault
      : true,
  );
}

/** Leaves the drafts of archived or deleted projects with no project. */
export function releaseLandingDraftProjects(
  projectIds: ReadonlySet<string>,
): void {
  const state = useLandingDraftStore.getState();
  const bound = [
    ...state.drafts.map((draft) => [draft.id, draft.projectBinding] as const),
    ...Object.entries(state.unmintedProjectBindings),
  ];
  for (const [draftId, binding] of bound) {
    const projectId = binding?.projectId ?? null;
    if (projectId === null || !projectIds.has(projectId)) continue;
    revertProjectValues(draftId, null);
    settleProjectDefaults(draftId, null);
  }
  state.releaseDraftProjects(projectIds);
}

/**
 * Swaps the folders of the project the draft leaves for the new one's while they
 * are untouched, and gives any other draft the new one's unless its folders are
 * the person's own. A page with no draft yet asks its composer for one.
 */
function bindProjectFolders(
  draftId: string,
  previousProjectId: string | null,
  projectId: string | null,
): void {
  const project =
    projectId === null
      ? null
      : selectProject(useProjectsStore.getState(), projectId);
  const draft = useLandingDraftStore
    .getState()
    .drafts.find((entry) => entry.id === draftId);
  if (project !== null && draft !== undefined && !keepsOwnFolders(draft)) {
    const hostId = draftHostId(draft);
    if (hostId !== null) {
      if (
        draft.workspace.folders.length > 0 &&
        holdsProjectFolders(draft, previousProjectId)
      ) {
        replaceWithProjectFolders(draftId, project, hostId);
      } else {
        selectProjectFolders(draftId, project, hostId);
      }
    }
  }
  const awaiting =
    project !== null &&
    draft === undefined &&
    pageNeedsFolders(draftId, project);
  awaitFolders(
    draftId,
    awaiting ? { projectId: project.id, replace: false } : null,
  );
}

function awaitFolders(draftId: string, awaited: AwaitedFolders | null): void {
  useLandingProjectStore.setState((state) => ({
    awaitingFoldersByDraftId: withDraftEntry(
      state.awaitingFoldersByDraftId,
      draftId,
      awaited,
    ),
  }));
}

/**
 * Whether the draft's folders are exactly the ones binding `projectId` selects
 * on its computer. A project that can no longer be read selected none.
 */
function holdsProjectFolders(
  draft: LandingDraftTab,
  projectId: string | null,
): boolean {
  if (projectId === null) return false;
  const project = selectProject(useProjectsStore.getState(), projectId);
  const hostId = draftHostId(draft);
  if (project === null || hostId === null) return false;
  const selected = new Set(
    projectFoldersOn(project, hostId).map((folder) => folder.path),
  );
  const { folders, folderInfoByPath } = draft.workspace;
  return (
    folders.length === selected.size &&
    folders.every(
      (path) => selected.has(path) && folderInfoByPath[path].hostId === hostId,
    )
  );
}

/** The computer the draft's task will run on. */
function draftHostId(draft: LandingDraftTab): string | null {
  return draft.namedHostId ?? readComposerHostIdSnapshot(draft.id);
}

/** Whether the person added or removed a folder, so a project leaves them. */
function keepsOwnFolders(draft: LandingDraftTab): boolean {
  return draft.projectBinding?.picked.folderList === true;
}

function pageNeedsFolders(draftId: string, project: Project): boolean {
  const hostId = readComposerHostIdSnapshot(null);
  return (
    hostId !== null &&
    currentBinding(draftId)?.picked.folderList !== true &&
    projectFoldersOn(project, hostId).length > 0
  );
}

/**
 * Selects the project's folders on `hostId`, the draft's computer, in place of
 * any it has. With none there, the draft keeps its own.
 */
export function selectProjectFolders(
  draftId: string,
  project: Project,
  hostId: string,
): void {
  if (projectFoldersOn(project, hostId).length === 0) return;
  replaceWithProjectFolders(draftId, project, hostId);
}

/**
 * Makes the draft's folders the project's on `hostId`, which may be none. A
 * folder that leaves takes its staged worktree choice with it, as when removed
 * by hand.
 */
function replaceWithProjectFolders(
  draftId: string,
  project: Project,
  hostId: string,
): void {
  const store = useLandingDraftStore.getState();
  const draft = store.drafts.find((entry) => entry.id === draftId);
  if (draft === undefined) return;
  const folders = projectFoldersOn(project, hostId);
  const wanted = new Set(folders.map((folder) => folder.path));
  for (const path of draft.workspace.folders) {
    if (wanted.has(path)) continue;
    useWorktreeIntentStagingStore
      .getState()
      .unstageEntry({ surface: "landing", hostId, draftId }, path);
    store.removeDraftFolder(draftId, path);
  }
  if (folders.length === 0) return;
  store.addDraftResolvedFolders(draftId, folders);
  store.setDraftWorkspacePrimary(draftId, folders[0].path);
}

function projectFoldersOn(
  project: Project,
  hostId: string,
): ReadonlyArray<WorkspaceFolderInfo> {
  return project.folders
    .filter((folder) => folder.hostId === hostId)
    .map((folder) => ({
      path: folder.workspacePath,
      name: folder.name,
      repoIdentifier: folder.repo,
      hostId,
    }));
}

/**
 * The draft a page was waiting on exists: gives it the folders, if it is still
 * for that project and the person has none of their own there, or those it has
 * are to be replaced.
 */
export function settleAwaitedFolders(draftId: string): void {
  const awaited =
    useLandingProjectStore.getState().awaitingFoldersByDraftId[draftId];
  if (awaited === undefined) return;
  awaitFolders(draftId, null);
  const { projectId, replace } = awaited;
  const draft = landingDraft(draftId);
  const project = selectProject(useProjectsStore.getState(), projectId);
  if (
    project === null ||
    draft === undefined ||
    (!replace && keepsOwnFolders(draft)) ||
    currentBinding(draftId)?.projectId !== projectId
  ) {
    return;
  }
  const hostId = draftHostId(draft);
  if (hostId === null) return;
  selectProjectFolders(draftId, project, hostId);
  if (replace) unstageProjectFolders(draftId, project);
}

function queueProjectDefaults(draftId: string, projectId: string | null): void {
  const project =
    projectId === null
      ? null
      : selectProject(useProjectsStore.getState(), projectId);
  const queued = project === null || project.defaults === null ? null : project;
  useLandingProjectStore.setState((state) => ({
    queuedDefaultsByDraftId: withDraftEntry(
      state.queuedDefaultsByDraftId,
      draftId,
      queued?.id ?? null,
    ),
    noticeByDraftId: withDraftEntry(state.noticeByDraftId, draftId, null),
  }));
}

function chooseProjectFoldersAgain(
  draftId: string,
  projectId: string | null,
): void {
  if (projectId === null) return;
  const project = selectProject(useProjectsStore.getState(), projectId);
  if (project !== null) unstageProjectFolders(draftId, project);
}

/**
 * Drops the draft's staged choice for each of the project's folders they did
 * not choose, so the folder picker chooses again as the project has it.
 */
export function unstageProjectFolders(draftId: string, project: Project): void {
  const chosen = currentBinding(draftId)?.picked.folders ?? [];
  // A page with no draft yet stages under no draft id.
  const minted = landingDraft(draftId) !== undefined;
  for (const { hostId, workspacePath } of project.folders) {
    if (chosen.includes(projectFolderKey(hostId, workspacePath))) continue;
    const key: WorktreeStagingKey = {
      surface: "landing",
      hostId,
      draftId: minted ? draftId : null,
    };
    // A setup script is only ever the person's own.
    const scripted = readStagedWorktreeIntent(key)?.entries.some(
      (entry) =>
        entry.workspacePath === workspacePath &&
        entry.kind === "worktree" &&
        entry.scripts !== null,
    );
    if (scripted === true) continue;
    useWorktreeIntentStagingStore.getState().unstageEntry(key, workspacePath);
  }
}

/**
 * Nothing more is applied to the draft: the defaults are on it, the person
 * chose for themselves, or they could not be applied, which `notice` says.
 */
export function settleProjectDefaults(
  draftId: string,
  notice: ProjectDefaultsNotice | null,
): void {
  const state = useLandingProjectStore.getState();
  const queued = state.queuedDefaultsByDraftId[draftId] ?? null;
  const shown = state.noticeByDraftId[draftId] ?? null;
  if (queued === null && shown === notice) return;
  useLandingProjectStore.setState({
    queuedDefaultsByDraftId: withDraftEntry(
      state.queuedDefaultsByDraftId,
      draftId,
      null,
    ),
    noticeByDraftId: withDraftEntry(state.noticeByDraftId, draftId, notice),
  });
}

/** {@link lastUsedRunSettings} with what was applied to `draftId`. */
export function landingDraftLastUsedSettings(
  draftId: string | null,
  next: ChatRunSettings,
  previous: ChatRunSettings | null,
): ChatRunSettings | null {
  return lastUsedRunSettings(
    next,
    previous,
    landingDraftAppliedDefaults(draftId),
  );
}

/** The project `draftId` is for. */
export function useLandingDraftProject(draftId: string | null): Project | null {
  const projectId = useLandingDraftStore(
    (state) => landingDraftProjectBinding(state, draftId)?.projectId ?? null,
  );
  return useProjectsStore((state) =>
    projectId === null ? null : selectProject(state, projectId),
  );
}

/** `projectFolderKey`s of the folders whose mode was picked in `draftId`. */
export function useLandingDraftPickedFolders(
  draftId: string | null,
): ReadonlyArray<string> {
  return useLandingDraftStore(
    (state) =>
      landingDraftProjectBinding(state, draftId)?.picked.folders ??
      NOTHING_PICKED.folders,
  );
}

/**
 * {@link agentMemoryWrites} for `draftId`, or `null` when no project wrote on it.
 */
export function landingDraftAgentMemoryWrites(
  draftId: string | null,
  hostId: string | null,
  settings: ChatRunSettings,
): ReadonlyArray<ChatRunSettings> | null {
  const applied = landingDraftAppliedDefaults(draftId);
  if (applied === null) return null;
  const memory = useComposerHarnessMemoryStore.getState();
  return agentMemoryWrites({
    settings,
    applied,
    remembered: memory.resolveModelSelection(
      hostId,
      settings.harnessId,
      settings.model,
    ),
    last: memory.resolveHarnessSwitch(hostId, settings.harnessId),
  });
}

function withDraftEntry<Value>(
  entries: Readonly<Partial<Record<string, Value>>>,
  draftId: string,
  value: Value | null,
): Readonly<Partial<Record<string, Value>>> {
  if (value !== null) return { ...entries, [draftId]: value };
  return Object.fromEntries(
    Object.entries(entries).filter(([id]) => id !== draftId),
  );
}

/** Records the context file in a draft's document, or that there is none. */
export function setLandingDraftProjectContext(
  draftId: string,
  context: LandingProjectContext | null,
): void {
  const binding = currentBinding(draftId);
  const picked = binding?.picked ?? NOTHING_PICKED;
  if (binding === null || binding.projectId === null) {
    saveBinding(draftId, bindingWithoutProject(picked, context));
    return;
  }
  saveBinding(draftId, { ...binding, context });
}

function saveBinding(
  draftId: string,
  binding: LandingProjectBinding | null,
): void {
  useLandingDraftStore.getState().setDraftProjectBinding(draftId, binding);
}

function currentBinding(draftId: string): LandingProjectBinding | null {
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId);
}

function landingDraft(draftId: string): LandingDraftTab | undefined {
  return useLandingDraftStore
    .getState()
    .drafts.find((entry) => entry.id === draftId);
}

/**
 * Leaves with no project every draft whose project is archived, or missing from
 * a list that holds others. An empty list is also what a store reset or not yet
 * loaded looks like, so it says nothing: a delete releases its drafts itself.
 */
export function releaseGoneDraftProjects(
  projects: ReadonlyArray<Project>,
): void {
  const state = useLandingDraftStore.getState();
  const gone = new Set(
    [
      ...state.drafts.map((draft) => draft.projectBinding),
      ...Object.values(state.unmintedProjectBindings),
    ]
      .flatMap((binding) => binding?.projectId ?? [])
      .filter((projectId) => isProjectGone(projectId, projects)),
  );
  if (gone.size > 0) releaseLandingDraftProjects(gone);
}

function isProjectGone(
  projectId: string,
  projects: ReadonlyArray<Project>,
): boolean {
  const project = projects.find((entry) => entry.id === projectId);
  return project === undefined ? projects.length > 0 : project.archived;
}

/**
 * Records, as a draft is sent, which project its task belongs to: the draft can
 * be gone by the time the create answers. A retry reuses the task id, so a send
 * with no project, or with one the store does not hold, drops what an earlier
 * one held. A store that takes no change yet cannot say what it holds, so the
 * project is kept.
 */
export function holdProjectFiling(
  draftId: string | null,
  epicId: string,
  prompt: string,
): void {
  const projectId =
    draftId === null
      ? null
      : (landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
          ?.projectId ?? null);
  if (
    projectId === null ||
    (projectsWritable() &&
      selectProject(useProjectsStore.getState(), projectId) === null)
  ) {
    dropHeldFiling(epicId);
    return;
  }
  holdFiling(epicId, {
    projectId,
    title: filedTitle(prompt),
    created: false,
  });
}

/** Files a created task in the project held for it. A no-op for any other. */
export function fileHeldProjectTask(epicId: string): void {
  const held = useLandingProjectStore.getState().filingByEpicId[epicId];
  if (held === undefined) return;
  holdFiling(epicId, { ...held, created: true });
  fileCreatedTasks();
}

// A project that was not there to file in arrives with the account's records.
useProjectsStore.subscribe(fileCreatedTasks);

/**
 * A task whose project the list does not hold stays: the list is empty between
 * an account's records arriving and being read, and holds another account's
 * projects after a switch.
 */
function fileCreatedTasks(): void {
  if (!projectsWritable()) return;
  const epicIds = Object.keys(useLandingProjectStore.getState().filingByEpicId);
  for (const epicId of epicIds) {
    // Read again: filing one task runs this again, within this loop.
    const held = useLandingProjectStore.getState().filingByEpicId[epicId];
    if (
      held === undefined ||
      !held.created ||
      selectProject(useProjectsStore.getState(), held.projectId) === null
    ) {
      continue;
    }
    dropHeldFiling(epicId);
    useProjectsStore.getState().fileTask({
      projectId: held.projectId,
      taskId: epicId,
      title: held.title,
      now: Date.now(),
    });
  }
}

function holdFiling(epicId: string, held: HeldFiling): void {
  useLandingProjectStore.setState((state) => ({
    filingByEpicId: { ...state.filingByEpicId, [epicId]: held },
  }));
}

function dropHeldFiling(epicId: string): void {
  const { filingByEpicId } = useLandingProjectStore.getState();
  if (filingByEpicId[epicId] === undefined) return;
  useLandingProjectStore.setState({
    filingByEpicId: Object.fromEntries(
      Object.entries(filingByEpicId).filter(([id]) => id !== epicId),
    ),
  });
}

/** A new task has no title yet, so it is filed under its prompt's first line. */
function filedTitle(prompt: string): string {
  const firstLine = prompt.trim().split("\n")[0].trim();
  return Array.from(firstLine).slice(0, FILED_TITLE_MAX_LENGTH).join("");
}
