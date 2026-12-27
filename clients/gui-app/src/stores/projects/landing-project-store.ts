import { useMemo } from "react";
import { create } from "zustand";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import { readComposerHostIdSnapshot } from "@/lib/composer/composer-host-snapshot";
import { buildChatRunSettings } from "@/lib/composer/chat-run-settings";
import {
  bindingWithoutProject,
  NOTHING_PICKED,
  type AppliedProjectDefaults,
  type ProjectPickedFields,
} from "@/lib/projects/landing-project-binding";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { projectContextNameIn } from "@/lib/composer/added-blocks";
import { projectFolderKey, type Project } from "@/lib/projects/project-model";
import {
  agentMemoryWrites,
  blankAppliedDefaults,
  lastUsedRunSettings,
  withoutProjectValues,
} from "@/lib/projects/project-run-defaults";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
  type LandingDraftTab,
} from "@/stores/home/landing-draft-store";
import {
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
  queuedDefaultsByDraftId: {},
  awaitingFoldersByDraftId: {},
  noticeByDraftId: {},
}));

/** Picks the project a draft is for, or with `null` none. */
export function setLandingDraftProject(
  draftId: string,
  projectId: string | null,
): void {
  const previous = currentBinding(draftId);
  const previousProjectId = previous?.projectId ?? null;
  if (projectId === previousProjectId) return;
  const picked = previous?.picked ?? NOTHING_PICKED;
  revertProjectValues(draftId, null);
  useLandingDraftStore
    .getState()
    .setDraftProjectBinding(
      draftId,
      projectId === null
        ? bindingWithoutProject(picked)
        : { projectId, includeContext: true, applied: null, picked },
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
  const hostId = readComposerHostIdSnapshot();
  if (hostId === null) return;
  if (landingDraft(draftId) !== undefined) {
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
 * for it, as "New task" from the project does.
 */
export function reapplyLandingDraftDefaults(draftId: string): void {
  const binding = currentBinding(draftId);
  if (binding === null || binding.projectId === null) return;
  revertProjectValues(draftId, null);
  useLandingDraftStore.getState().setDraftProjectBinding(draftId, {
    projectId: binding.projectId,
    includeContext: true,
    applied: null,
    picked: binding.picked,
  });
  queueProjectDefaults(draftId, binding.projectId);
  chooseProjectFoldersAgain(draftId, binding.projectId);
}

/** Sends this draft without its project's context. */
export function leaveOutLandingDraftContext(draftId: string): void {
  const binding = currentBinding(draftId);
  if (binding === null) return;
  useLandingDraftStore
    .getState()
    .setDraftProjectBinding(draftId, { ...binding, includeContext: false });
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
  if (binding === null || binding.applied === null) return;
  const { applied } = binding;
  revertProjectValues(draftId, hostId);
  recordLandingDraftApplied(
    draftId,
    blankAppliedDefaults(hostId, applied, null),
  );
  queueProjectDefaults(draftId, binding.projectId);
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
  useLandingDraftStore
    .getState()
    .setDraftProjectBinding(draftId, { ...binding, applied });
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

/** The person added or removed a folder, in a draft or a page yet to have one. */
export function noteProjectFolderListPick(draftId: string): void {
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
    if (
      binding === undefined ||
      binding.projectId === null ||
      !projectIds.has(binding.projectId)
    ) {
      continue;
    }
    revertProjectValues(draftId, null);
    settleProjectDefaults(draftId, null);
  }
  state.releaseDraftProjects(projectIds);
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

/**
 * The draft a page was waiting on exists: gives it the folders, if it is still
 * for that project and the person has none of their own there, or those it has
 * are to be replaced.
 */
export function settleAwaitedFolders(draftId: string): void {
  const { awaitingFoldersByDraftId } = useLandingProjectStore.getState();
  const awaited = awaitingFoldersByDraftId[draftId];
  if (awaited === undefined) return;
  awaitFolders(draftId, null);
  const { projectId, replace } = awaited;
  const draft = landingDraft(draftId);
  const project = selectProject(useProjectsStore.getState(), projectId);
  const hostId = readComposerHostIdSnapshot();
  if (
    project === null ||
    draft === undefined ||
    hostId === null ||
    (!replace && keepsOwnFolders(draft)) ||
    currentBinding(draftId)?.projectId !== projectId
  ) {
    return;
  }
  selectProjectFolders(draftId, project, hostId);
  if (replace) unstageProjectFolders(draftId, project);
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
 * The context block a draft's first message carries, or `null` when the draft
 * is for no project, leaves it out, or the project has nothing to say.
 */
export function landingDraftContextBlock(
  draftId: string | null,
): string | null {
  const binding = landingDraftProjectBinding(
    useLandingDraftStore.getState(),
    draftId,
  );
  if (binding === null || binding.projectId === null) return null;
  if (!binding.includeContext) return null;
  const project = selectProject(useProjectsStore.getState(), binding.projectId);
  return project === null ? null : buildProjectContextBlock(project);
}

/** The project whose context the draft's first message will carry, if any. */
export function useLandingDraftContextProject(
  draftId: string | null,
): Project | null {
  const projectId = useLandingDraftStore((state) => {
    const binding = landingDraftProjectBinding(state, draftId);
    return binding !== null && binding.includeContext
      ? binding.projectId
      : null;
  });
  const project = useProjectsStore((state) =>
    projectId === null ? null : selectProject(state, projectId),
  );
  return useMemo(
    () =>
      project === null || buildProjectContextBlock(project) === null
        ? null
        : project,
    [project],
  );
}

/**
 * A message handed back as a draft of its own lost its context block with the
 * task it was for. Where it carried one, the draft takes that task's project,
 * so sending it again carries the context.
 */
export function bindReturnedDraftToTaskProject(
  draftId: string | null,
  taskId: string,
  sent: JsonContent,
): void {
  if (draftId === null || projectContextNameIn(sent) === null) return;
  const project = selectActiveTaskProject(useProjectsStore.getState(), taskId);
  const binding = currentBinding(draftId);
  // A project the draft already has is the person's.
  if (project === null || (binding?.projectId ?? null) !== null) return;
  useLandingDraftStore.getState().setDraftProjectBinding(draftId, {
    projectId: project.id,
    includeContext: true,
    applied: null,
    picked: binding?.picked ?? NOTHING_PICKED,
  });
}

/** A task being started from a draft that is for a project. */
export interface ProjectFiling {
  readonly projectId: string;
  readonly title: string;
}

/**
 * Where the task a draft is being sent as belongs. Read as it is sent: the
 * draft can be gone by the time the create answers.
 */
export function projectFilingFor(
  draftId: string | null,
  prompt: string,
): ProjectFiling | null {
  const binding = landingDraftProjectBinding(
    useLandingDraftStore.getState(),
    draftId,
  );
  const projectId = binding?.projectId ?? null;
  return projectId === null ? null : { projectId, title: filedTitle(prompt) };
}

/** Files a created task. A project that is gone by then takes nothing. */
export function fileProjectTask(
  filing: ProjectFiling | null,
  taskId: string,
): void {
  if (filing === null) return;
  useProjectsStore.getState().fileTask({ ...filing, taskId, now: Date.now() });
}

/** A new task has no title yet, so it is filed under its prompt's first line. */
function filedTitle(prompt: string): string {
  const firstLine = prompt.trim().split("\n")[0].trim();
  return Array.from(firstLine).slice(0, FILED_TITLE_MAX_LENGTH).join("");
}

function isProjectGone(
  projectId: string,
  projects: ReadonlyArray<Project>,
): boolean {
  const project = projects.find((entry) => entry.id === projectId);
  return project === undefined ? projects.length > 0 : project.archived;
}

function currentBinding(draftId: string) {
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId);
}

function recordDraftPick(
  draftId: string,
  add: (picked: ProjectPickedFields) => ProjectPickedFields,
): void {
  const binding = currentBinding(draftId);
  const picked = add(binding?.picked ?? NOTHING_PICKED);
  useLandingDraftStore
    .getState()
    .setDraftProjectBinding(
      draftId,
      binding === null ? bindingWithoutProject(picked) : { ...binding, picked },
    );
}

function landingDraft(draftId: string): LandingDraftTab | undefined {
  return useLandingDraftStore
    .getState()
    .drafts.find((entry) => entry.id === draftId);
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

/**
 * Takes what the project wrote off the draft, leaving what was changed since.
 * `hostId` is the computer to take ordinary values from, or the draft's.
 */
function revertProjectValues(draftId: string, hostId: string | null): void {
  const settings = landingDraft(draftId)?.settings ?? null;
  const applied = landingDraftAppliedDefaults(draftId);
  if (settings === null || applied === null) return;
  const next = withoutProjectValues(
    settings,
    applied,
    ordinaryRunSettings(
      hostId ?? readComposerHostIdSnapshot() ?? applied.hostId,
      applied.replaced,
    ),
  );
  // Settings are stored with a model.
  if (next.model.length === 0) return;
  useLandingDraftStore.getState().setDraftSettings(draftId, next);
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
  const draft = landingDraft(draftId);
  const hostId = readComposerHostIdSnapshot();
  if (
    project !== null &&
    draft !== undefined &&
    hostId !== null &&
    !keepsOwnFolders(draft)
  ) {
    if (
      draft.workspace.folders.length > 0 &&
      holdsProjectFolders(draft, previousProjectId)
    ) {
      replaceWithProjectFolders(draftId, project, hostId);
    } else {
      selectProjectFolders(draftId, project, hostId);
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
  const hostId = readComposerHostIdSnapshot();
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

/** Whether the person added or removed a folder, so a project leaves them. */
function keepsOwnFolders(draft: LandingDraftTab): boolean {
  return draft.projectBinding?.picked.folderList === true;
}

function pageNeedsFolders(draftId: string, project: Project): boolean {
  const hostId = readComposerHostIdSnapshot();
  return (
    hostId !== null &&
    currentBinding(draftId)?.picked.folderList !== true &&
    projectFoldersOn(project, hostId).length > 0
  );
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
  const draft = landingDraft(draftId);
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
