import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import { toSelectablePermissionMode } from "@traycer/protocol/persistence/epic/foundation";
import {
  normalizePermissionMode,
  normalizeReasoningForModel,
  type HarnessOption,
  type ModelOption,
} from "@/components/home/data/landing-options";
import type { AppliedProjectDefaults } from "@/lib/projects/landing-project-binding";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";

/** A project's default model, resolved on the draft's computer. */
type ProjectModelPick = Pick<
  ChatRunSettings,
  "harnessId" | "model" | "reasoningEffort" | "serviceTier" | "profileId"
>;

/** What the draft's computer says about the agent a project's defaults name. */
export interface ProjectModelCatalog {
  /** A read the defaults need failed, with nothing to fall back on. */
  readonly failed: boolean;
  /** Undefined until the computer has listed its agents. */
  readonly harnesses: ReadonlyArray<HarnessOption> | undefined;
  /** Undefined until the default agent's models are read. */
  readonly models: ReadonlyArray<ModelOption> | undefined;
  /** The account the agent's pick runs on. */
  readonly profileId: ProjectModelPick["profileId"];
}

type ProjectModelAvailability =
  /** The defaults name no agent. */
  | { readonly kind: "unnamed" }
  /** The computer has not answered yet. */
  | { readonly kind: "reading" }
  | { readonly kind: "failed" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "available";
      readonly harnessId: ProjectModelPick["harnessId"];
      readonly model: ModelOption;
    };

/**
 * Whether the computer has what the defaults name. A project that names an
 * agent and no model takes the one last used for it there, then its first.
 */
export function projectModelAvailability(input: {
  readonly defaults: ProjectTaskDefaults;
  readonly catalog: ProjectModelCatalog;
  /** Empty when none is remembered. */
  readonly rememberedModel: string;
}): ProjectModelAvailability {
  const { defaults, catalog, rememberedModel } = input;
  const { harnessId, permissionMode } = defaults;
  const { failed, harnesses, models } = catalog;
  // Folder choices alone need nothing from the computer's catalog.
  if (harnessId === null && permissionMode === null) return { kind: "unnamed" };
  if (failed) return { kind: "failed" };
  if (harnesses === undefined) return { kind: "reading" };
  if (harnessId === null) return { kind: "unnamed" };
  if (!harnesses.some((entry) => entry.id === harnessId && entry.available)) {
    return { kind: "unavailable" };
  }
  if (models === undefined) return { kind: "reading" };
  const slug =
    defaults.model ??
    (rememberedModel.length > 0 ? rememberedModel : models.at(0)?.slug);
  const model = models.find((entry) => entry.slug === slug);
  return model === undefined
    ? { kind: "unavailable" }
    : { kind: "available", harnessId, model };
}

/**
 * The run settings for an available default model. What the project does not
 * set stays as the composer shows it for this model, else as remembered, and
 * the effort is one the model offers.
 */
export function projectModelPick(input: {
  readonly defaults: ProjectTaskDefaults;
  readonly harnessId: ProjectModelPick["harnessId"];
  readonly model: ModelOption;
  readonly current: ChatRunSettings;
  readonly remembered: Pick<ChatRunSettings, "reasoningEffort" | "serviceTier">;
  readonly profileId: ProjectModelPick["profileId"];
}): ProjectModelPick {
  const { defaults, harnessId, model, current, remembered, profileId } = input;
  const own =
    current.harnessId === harnessId && current.model === model.slug
      ? current
      : remembered;
  const effort = normalizeReasoningForModel(
    defaults.reasoningEffort ?? own.reasoningEffort ?? "",
    model,
    "model-default",
  );
  return {
    harnessId,
    model: model.slug,
    reasoningEffort: effort.length === 0 ? null : effort,
    serviceTier: own.serviceTier,
    profileId,
  };
}

/** `settings` when they name a model, which only then can be written back. */
function withModel(settings: ChatRunSettings | null): ChatRunSettings | null {
  return settings === null || settings.model.length === 0 ? null : settings;
}

/** A record of defaults that have written nothing on this computer yet. */
export function blankAppliedDefaults(
  hostId: string,
  previous: AppliedProjectDefaults | null,
  current: ChatRunSettings | null,
): AppliedProjectDefaults {
  return {
    hostId,
    harnessId: null,
    model: null,
    reasoningEffort: null,
    permissionMode: null,
    picked: previous?.picked ?? {
      model: false,
      reasoningEffort: false,
      permissionMode: false,
    },
    replaced: previous === null ? withModel(current) : previous.replaced,
  };
}

function withProjectRun(
  current: ChatRunSettings,
  run: ProjectModelPick | null,
  keepsEffort: boolean,
): ChatRunSettings {
  if (run === null) return current;
  return {
    ...current,
    ...run,
    reasoningEffort: keepsEffort
      ? current.reasoningEffort
      : run.reasoningEffort,
    ultracode:
      current.ultracode &&
      run.harnessId === current.harnessId &&
      run.model === current.model,
  };
}

interface ProjectDraftWrite {
  /** `null` when the draft stays as it is. */
  readonly settings: ChatRunSettings | null;
  readonly applied: AppliedProjectDefaults;
}

/**
 * What the defaults put on a draft that shows `current`, over nothing the
 * person picked. `null` waits: settings are stored with a model, and the
 * composer has none yet.
 */
export function projectDraftWrite(input: {
  readonly current: ChatRunSettings;
  readonly defaults: ProjectTaskDefaults;
  readonly pick: ProjectModelPick | null;
  readonly record: AppliedProjectDefaults;
  readonly harnesses: ReadonlyArray<HarnessOption>;
  readonly hostKnowsAutoMode: boolean;
}): ProjectDraftWrite | null {
  const { current, defaults, record } = input;
  const { picked } = record;
  const run = picked.model ? null : input.pick;
  const permission = picked.permissionMode ? null : defaults.permissionMode;
  if (run === null && permission === null) {
    return { settings: null, applied: record };
  }
  const ran = withProjectRun(current, run, picked.reasoningEffort);
  const settings =
    permission === null
      ? ran
      : {
          ...ran,
          permissionMode: normalizePermissionMode(
            toSelectablePermissionMode(permission),
            input.harnesses.find((entry) => entry.id === ran.harnessId)
              ?.supportedPermissionModes ?? null,
            input.hostKnowsAutoMode,
          ),
        };
  if (settings.model.length === 0) return null;
  return {
    settings,
    applied: {
      ...record,
      harnessId: run === null ? null : settings.harnessId,
      model: run === null ? null : settings.model,
      reasoningEffort:
        run === null || picked.reasoningEffort
          ? null
          : settings.reasoningEffort,
      permissionMode: permission === null ? null : settings.permissionMode,
    },
  };
}

function holdsAppliedModel(
  settings: ChatRunSettings,
  applied: AppliedProjectDefaults,
): boolean {
  return (
    applied.model !== null &&
    settings.model === applied.model &&
    settings.harnessId === applied.harnessId
  );
}

function holdsAppliedEffort(
  settings: ChatRunSettings,
  applied: AppliedProjectDefaults,
): boolean {
  return (
    applied.model !== null &&
    settings.reasoningEffort === applied.reasoningEffort
  );
}

function holdsAppliedPermission(
  settings: ChatRunSettings,
  applied: AppliedProjectDefaults,
): boolean {
  return (
    applied.permissionMode !== null &&
    settings.permissionMode === applied.permissionMode
  );
}

/**
 * `settings` with every field still holding what the project wrote taken from
 * `other`; a field changed since stays. The agent and its model go together,
 * and an account or speed goes with its agent.
 */
export function withoutProjectValues(
  settings: ChatRunSettings,
  applied: AppliedProjectDefaults,
  other: ChatRunSettings,
): ChatRunSettings {
  const model = holdsAppliedModel(settings, applied);
  const agent = model && settings.harnessId !== other.harnessId;
  return {
    ...settings,
    ...(model ? { harnessId: other.harnessId, model: other.model } : {}),
    ...(agent
      ? {
          profileId: other.profileId,
          serviceTier: other.serviceTier,
          ultracode: false,
        }
      : {}),
    reasoningEffort: holdsAppliedEffort(settings, applied)
      ? other.reasoningEffort
      : settings.reasoningEffort,
    permissionMode: holdsAppliedPermission(settings, applied)
      ? other.permissionMode
      : settings.permissionMode,
  };
}

/**
 * What to remember as last used when `next` is used on a draft: what the
 * project wrote keeps its earlier value, so it does not reach tasks outside the
 * project. `null` remembers nothing: there is no earlier value to keep.
 */
export function lastUsedRunSettings(
  next: ChatRunSettings,
  previous: ChatRunSettings | null,
  applied: AppliedProjectDefaults | null,
): ChatRunSettings | null {
  if (
    applied === null ||
    !(
      holdsAppliedModel(next, applied) ||
      holdsAppliedEffort(next, applied) ||
      holdsAppliedPermission(next, applied)
    )
  ) {
    return next;
  }
  return previous === null
    ? null
    : withoutProjectValues(next, applied, previous);
}

/**
 * The model records to make, in order, for an agent run with `settings` on a
 * draft. A model the project wrote does not become the agent's last one: with
 * the person's own effort or speed on it, the last model is recorded again
 * after it, and with none to record again, nothing is.
 */
export function agentMemoryWrites(input: {
  readonly settings: ChatRunSettings;
  readonly applied: AppliedProjectDefaults;
  /** What is remembered for this agent and model. */
  readonly remembered: Pick<ChatRunSettings, "reasoningEffort" | "serviceTier">;
  /** The agent's last model; an empty slug when there is none. */
  readonly last: Pick<ChatRunSettings, "reasoningEffort" | "serviceTier"> & {
    readonly modelSlug: string;
  };
}): ReadonlyArray<ChatRunSettings> {
  const { settings, applied, remembered, last } = input;
  const own = holdsAppliedEffort(settings, applied)
    ? { ...settings, reasoningEffort: remembered.reasoningEffort }
    : settings;
  if (!holdsAppliedModel(settings, applied)) return [own];
  const unchanged =
    own.reasoningEffort === remembered.reasoningEffort &&
    own.serviceTier === remembered.serviceTier;
  if (unchanged || last.modelSlug.length === 0) return [];
  if (last.modelSlug === own.model) return [own];
  return [
    own,
    {
      ...own,
      model: last.modelSlug,
      reasoningEffort: last.reasoningEffort,
      serviceTier: last.serviceTier,
    },
  ];
}
