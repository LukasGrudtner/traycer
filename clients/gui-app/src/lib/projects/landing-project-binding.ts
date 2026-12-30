import { z } from "zod";
import {
  chatRunSettingsSchema,
  type ChatRunSettings,
} from "@traycer/protocol/host/agent/gui/subscribe";
import type { DesktopJsonValue } from "@/lib/windows/types";

/** The context file the app attached to a draft. */
export interface LandingProjectContext {
  /** The project the file was built from. */
  readonly projectId: string;
  /** The SHA-256 of the file: how its node is told from the person's own. */
  readonly hash: string;
}

/**
 * What a project's defaults put on a draft, field by field, as written there;
 * `null` where they wrote nothing. A field the draft still holds is the
 * project's, any other is the person's.
 */
export interface AppliedProjectDefaults {
  /** The computer the defaults were last read against. */
  readonly hostId: string;
  readonly harnessId: string | null;
  readonly model: string | null;
  readonly reasoningEffort: string | null;
  readonly permissionMode: string | null;
  /**
   * What the draft showed before the project first wrote on it: the model to
   * go back to where this computer remembers none.
   */
  readonly replaced: ChatRunSettings | null;
}

/**
 * What the person picked in a draft, which no project's defaults write over,
 * whether it was picked before the project or after.
 */
export interface ProjectPickedFields {
  /** The agent or its model. */
  readonly model: boolean;
  readonly reasoningEffort: boolean;
  readonly permissionMode: boolean;
  /** `projectFolderKey`s of the folders whose workspace mode they chose. */
  readonly folders: ReadonlyArray<string>;
  /** Whether they added or removed a folder themselves. */
  readonly folderList: boolean;
}

export const NOTHING_PICKED: ProjectPickedFields = {
  model: false,
  reasoningEffort: false,
  permissionMode: false,
  folders: [],
  folderList: false,
};

/**
 * The project a Start page draft is for, and what was picked in it. Saved with
 * the draft on this device; no host document carries it.
 */
export interface LandingProjectBinding {
  /** `null` for a draft in no project. */
  readonly projectId: string | null;
  /** False for a draft saved with its project context left out. */
  readonly includeContext: boolean;
  /**
   * Set once the file is in the document, and kept when the person removes it,
   * so it is not attached again.
   */
  readonly context: LandingProjectContext | null;
  /** `null` until the project's defaults have written on the draft. */
  readonly applied: AppliedProjectDefaults | null;
  readonly picked: ProjectPickedFields;
}

/**
 * A draft in no project: `null` when there is neither a pick to keep nor a
 * context file still to be taken out.
 */
export function bindingWithoutProject(
  picked: ProjectPickedFields,
  context: LandingProjectContext | null,
): LandingProjectBinding | null {
  return context === null && samePickedFields(picked, NOTHING_PICKED)
    ? null
    : {
        projectId: null,
        includeContext: true,
        context,
        applied: null,
        picked,
      };
}

const appliedSchema = z.object({
  hostId: z.string(),
  harnessId: z.string().nullable(),
  model: z.string().nullable(),
  reasoningEffort: z.string().nullable(),
  permissionMode: z.string().nullable(),
  replaced: chatRunSettingsSchema.nullable(),
});

const pickedSchema = z.object({
  model: z.boolean(),
  reasoningEffort: z.boolean(),
  permissionMode: z.boolean(),
  folders: z.array(z.string()),
  // Picks saved before this was noted carry none.
  folderList: z.boolean().default(false),
});

const bindingSchema = z.object({
  projectId: z.string().min(1).nullable(),
  includeContext: z.boolean(),
  // A draft saved by the 1.5 app, which sent the context as text, has none.
  context: z
    .object({ projectId: z.string(), hash: z.string() })
    .nullable()
    .default(null),
  // A malformed record reads as nothing applied.
  applied: appliedSchema.nullable().catch(null),
  picked: pickedSchema.catch({ ...NOTHING_PICKED, folders: [] }),
});

/** A stored value is not trusted: a malformed one reads as no project. */
export function parseLandingProjectBinding(
  value: unknown,
): LandingProjectBinding | null {
  const result = bindingSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function landingProjectBindingToDesktopValue(
  binding: LandingProjectBinding,
): DesktopJsonValue {
  const { applied, context } = binding;
  return {
    projectId: binding.projectId,
    includeContext: binding.includeContext,
    context:
      context === null
        ? null
        : { projectId: context.projectId, hash: context.hash },
    applied:
      applied === null
        ? null
        : {
            ...applied,
            replaced:
              applied.replaced === null ? null : { ...applied.replaced },
          },
    picked: { ...binding.picked, folders: [...binding.picked.folders] },
  };
}

export function sameLandingProjectBinding(
  left: LandingProjectBinding | undefined,
  right: LandingProjectBinding | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.projectId === right.projectId &&
    left.includeContext === right.includeContext &&
    left.context?.projectId === right.context?.projectId &&
    left.context?.hash === right.context?.hash &&
    sameAppliedDefaults(left.applied, right.applied) &&
    samePickedFields(left.picked, right.picked)
  );
}

function samePickedFields(
  left: ProjectPickedFields,
  right: ProjectPickedFields,
): boolean {
  return (
    left.model === right.model &&
    left.reasoningEffort === right.reasoningEffort &&
    left.permissionMode === right.permissionMode &&
    left.folderList === right.folderList &&
    left.folders.length === right.folders.length &&
    left.folders.every((key, index) => key === right.folders[index])
  );
}

function sameAppliedDefaults(
  left: AppliedProjectDefaults | null,
  right: AppliedProjectDefaults | null,
): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.hostId === right.hostId &&
    left.harnessId === right.harnessId &&
    left.model === right.model &&
    left.reasoningEffort === right.reasoningEffort &&
    left.permissionMode === right.permissionMode &&
    // Set once, with the record.
    left.replaced?.harnessId === right.replaced?.harnessId &&
    left.replaced?.model === right.replaced?.model
  );
}
