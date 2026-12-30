import { useEffect } from "react";
import { useStore } from "zustand";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import { getNegotiatedHostMethodVersion } from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import { autoModeOfferableHere } from "@/components/home/data/landing-options";
import {
  useGuiHarnessesQueryForClient,
  useGuiHarnessModelsQueryForClient,
} from "@/hooks/harnesses/use-gui-harness-catalog";
import type { HostRpcRegistry } from "@/lib/host";
import { NOTHING_PICKED } from "@/lib/projects/landing-project-binding";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";
import {
  blankAppliedDefaults,
  projectDraftWrite,
  projectModelAvailability,
  projectModelPick,
  type ProjectModelCatalog,
} from "@/lib/projects/project-run-defaults";
import { pickedRunSettings } from "@/lib/sandboxes/pending-sandbox-send";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import type { ComposerToolbarStore } from "@/stores/composer/composer-toolbar-store";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import {
  landingDraftAppliedDefaults,
  recordLandingDraftApplied,
  reevaluateProjectDefaults,
  settleAwaitedFolders,
  settleProjectDefaults,
  unstageProjectDefaultFolders,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * Finishes binding a draft to a project: makes the draft the page lacked for
 * the project's folders, and applies the project's defaults once the computer
 * has said which models it has. The values go on the draft only.
 */
export function useProjectTaskDefaults(input: {
  readonly draftId: string | null;
  /** `draftId`, or the id the page's draft will be created under. */
  readonly draftKey: string | null;
  readonly ensureDraftId: () => string;
  readonly toolbarStore: ComposerToolbarStore;
  readonly client: HostClient<HostRpcRegistry> | null;
  readonly hostId: string | null;
  readonly disabled: boolean;
}): void {
  const { draftId, draftKey, ensureDraftId, toolbarStore } = input;
  const { client, hostId, disabled } = input;
  const queuedProjectId = useLandingProjectStore((state) =>
    draftKey === null
      ? null
      : (state.queuedDefaultsByDraftId[draftKey] ?? null),
  );
  const project = useProjectsStore((state) =>
    queuedProjectId === null ? null : selectProject(state, queuedProjectId),
  );
  useAwaitedProjectFolders({ draftKey, ensureDraftId, disabled });
  useComputerReevaluation({ draftKey, hostId, disabled });
  const catalog = useProjectModelCatalog({
    defaults: project?.defaults ?? null,
    toolbarStore,
    client,
    hostId,
  });
  const { failed, harnesses, models, profileId } = catalog;
  // A composer that has no model yet gets one later, and the write waits for it.
  const shownModel = useStore(
    toolbarStore,
    (state) => state.selection.modelSlug,
  );

  useEffect(() => {
    if (draftKey === null || queuedProjectId === null) return;
    if (disabled || hostId === null) return;
    const binding = landingDraftProjectBinding(
      useLandingDraftStore.getState(),
      draftKey,
    );
    // The draft may have left the project since the defaults were queued.
    const defaults =
      binding?.projectId === queuedProjectId
        ? (project?.defaults ?? null)
        : null;
    if (project === null || defaults === null) {
      settleProjectDefaults(draftKey, null);
      return;
    }
    if (draftId === null) {
      // The settings and folder choices are a draft's, so there has to be one.
      unstageProjectDefaultFolders(ensureDraftId(), project);
      return;
    }
    applyProjectDefaults({
      draftId,
      projectId: project.id,
      defaults,
      catalog: { failed, harnesses, models, profileId },
      hostId,
      toolbarStore,
    });
  }, [
    disabled,
    draftId,
    draftKey,
    ensureDraftId,
    failed,
    harnesses,
    hostId,
    models,
    profileId,
    project,
    queuedProjectId,
    shownModel,
    toolbarStore,
  ]);
}

/**
 * Selects the folders of a project picked on a page that had no draft, once
 * the page can make one.
 */
function useAwaitedProjectFolders(input: {
  readonly draftKey: string | null;
  readonly ensureDraftId: () => string;
  readonly disabled: boolean;
}): void {
  const { draftKey, ensureDraftId, disabled } = input;
  const awaitsFolders = useLandingProjectStore(
    (state) =>
      draftKey !== null &&
      state.awaitingFoldersByDraftId[draftKey] !== undefined,
  );
  useEffect(() => {
    if (awaitsFolders && !disabled) settleAwaitedFolders(ensureDraftId());
  }, [awaitsFolders, disabled, ensureDraftId]);
}

/**
 * Reads the project's defaults again when the draft's task will run on another
 * computer than the one they were applied on.
 */
function useComputerReevaluation(input: {
  readonly draftKey: string | null;
  readonly hostId: string | null;
  readonly disabled: boolean;
}): void {
  const { draftKey, hostId, disabled } = input;
  const appliedHostId = useLandingDraftStore(
    (state) =>
      landingDraftProjectBinding(state, draftKey)?.applied?.hostId ?? null,
  );
  useEffect(() => {
    if (draftKey === null || hostId === null || disabled) return;
    if (appliedHostId === null || appliedHostId === hostId) return;
    reevaluateProjectDefaults(draftKey, hostId);
  }, [appliedHostId, disabled, draftKey, hostId]);
}

/** Reads the default agent's availability and models from the computer. */
function useProjectModelCatalog(input: {
  readonly defaults: ProjectTaskDefaults | null;
  readonly toolbarStore: ComposerToolbarStore;
  readonly client: HostClient<HostRpcRegistry> | null;
  readonly hostId: string | null;
}): ProjectModelCatalog {
  const { defaults, toolbarStore, client, hostId } = input;
  const harnessId = defaults?.harnessId ?? null;
  const shown = useStore(toolbarStore, (state) => state.selection);
  // A permission mode alone still needs the agents' list: it says which modes
  // the shown agent takes.
  const reading =
    client !== null &&
    (harnessId !== null || (defaults?.permissionMode ?? null) !== null);
  const harnessesQuery = useGuiHarnessesQueryForClient(client, {
    enabled: reading,
    subscribed: reading,
  });
  const harnesses = harnessesQuery.data?.harnesses;
  const profileId = projectAgentProfile(hostId, harnessId, shown);
  const readingModels =
    reading &&
    harnesses?.some((entry) => entry.id === harnessId && entry.available) ===
      true;
  const modelsQuery = useGuiHarnessModelsQueryForClient(
    client,
    harnessId ?? shown.harnessId,
    null,
    { enabled: readingModels, subscribed: readingModels, profileId },
  );
  const models = modelsQuery.data?.models;
  const failed =
    readFailed(reading, harnessesQuery.isError, harnesses) ||
    readFailed(readingModels, modelsQuery.isError, models);
  return { failed, harnesses, models, profileId };
}

/** Whether a read that was asked for failed with nothing to fall back on. */
function readFailed(
  asked: boolean,
  isError: boolean,
  data: ReadonlyArray<object> | undefined,
): boolean {
  return asked && isError && data === undefined;
}

/** Another agent's account is the one last used for it on this computer. */
function projectAgentProfile(
  hostId: string | null,
  harnessId: ProjectTaskDefaults["harnessId"],
  shown: Pick<ChatRunSettings, "harnessId" | "profileId">,
): ProjectModelCatalog["profileId"] {
  return harnessId === null || harnessId === shown.harnessId
    ? shown.profileId
    : useComposerHarnessMemoryStore
        .getState()
        .resolveLastProfile(hostId, harnessId);
}

/**
 * Puts the defaults the computer can honour on the draft, records what it
 * wrote, and notes what it could not apply. Does nothing while an answer is
 * still missing.
 */
function applyProjectDefaults(input: {
  readonly draftId: string;
  readonly projectId: string;
  readonly defaults: ProjectTaskDefaults;
  readonly catalog: ProjectModelCatalog;
  readonly hostId: string;
  readonly toolbarStore: ComposerToolbarStore;
}): void {
  const { draftId, projectId, defaults, catalog, hostId, toolbarStore } = input;
  const memory = useComposerHarnessMemoryStore.getState();
  const availability = projectModelAvailability({
    defaults,
    catalog,
    rememberedModel:
      defaults.harnessId === null
        ? ""
        : memory.resolveHarnessSwitch(hostId, defaults.harnessId).modelSlug,
  });
  if (availability.kind === "reading") return;
  const picked =
    landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
      ?.picked ?? NOTHING_PICKED;
  const toolbar = toolbarStore.getState();
  const current = pickedRunSettings(toolbar);
  const record = blankAppliedDefaults(
    hostId,
    landingDraftAppliedDefaults(draftId),
    current,
  );
  if (availability.kind === "failed") {
    // Recorded all the same: another computer may answer.
    recordLandingDraftApplied(draftId, record);
    settleProjectDefaults(draftId, { projectId, reason: "unread" });
    return;
  }
  const pick =
    availability.kind === "available"
      ? projectModelPick({
          defaults,
          harnessId: availability.harnessId,
          model: availability.model,
          current,
          remembered: memory.resolveModelSelection(
            hostId,
            availability.harnessId,
            availability.model.slug,
          ),
          profileId: catalog.profileId,
        })
      : null;
  const write = projectDraftWrite({
    current,
    defaults,
    pick,
    record,
    picked,
    harnesses: catalog.harnesses ?? [],
    hostKnowsAutoMode: autoModeOfferableHere(
      getNegotiatedHostMethodVersion(hostId, "agent.gui.listHarnesses"),
      null,
    ),
  });
  if (write === null) return;
  if (write.settings !== null) {
    useLandingDraftStore
      .getState()
      .setDraftRunSelection(draftId, write.settings, !toolbar.accountChosen);
  }
  recordLandingDraftApplied(draftId, write.applied);
  settleProjectDefaults(
    draftId,
    availability.kind === "unavailable" && !picked.model
      ? { projectId, reason: "unavailable" }
      : null,
  );
}
