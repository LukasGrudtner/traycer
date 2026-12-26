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
  /** What the person picked, which another computer must not write over. */
  readonly picked: ProjectPickedFields;
  /**
   * What the draft showed before the project first wrote on it: the model to
   * go back to where this computer remembers none.
   */
  readonly replaced: ChatRunSettings | null;
}

interface ProjectPickedFields {
  /** The agent or its model. */
  readonly model: boolean;
  readonly reasoningEffort: boolean;
  readonly permissionMode: boolean;
}

/**
 * The project a Start page draft is for. Saved with the draft on this device;
 * no host document carries it.
 */
export interface LandingProjectBinding {
  /** `null` once the person picks no project. */
  readonly projectId: string | null;
  /**
   * Set once the file is in the document, and kept when the person removes it,
   * so it is not attached again.
   */
  readonly context: LandingProjectContext | null;
  /** Absent until the project's defaults have been read for the draft. */
  readonly applied?: AppliedProjectDefaults;
}

const appliedSchema = z.object({
  hostId: z.string(),
  harnessId: z.string().nullable(),
  model: z.string().nullable(),
  reasoningEffort: z.string().nullable(),
  permissionMode: z.string().nullable(),
  picked: z.object({
    model: z.boolean(),
    reasoningEffort: z.boolean(),
    permissionMode: z.boolean(),
  }),
  replaced: chatRunSettingsSchema.nullable(),
});

const bindingSchema = z.object({
  projectId: z.string().nullable(),
  context: z.object({ projectId: z.string(), hash: z.string() }).nullable(),
  // A malformed record reads as nothing applied.
  applied: appliedSchema.optional().catch(undefined),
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
  const value = {
    projectId: binding.projectId,
    context:
      binding.context === null
        ? null
        : {
            projectId: binding.context.projectId,
            hash: binding.context.hash,
          },
  };
  return binding.applied === undefined
    ? value
    : { ...value, applied: appliedToDesktopValue(binding.applied) };
}

function appliedToDesktopValue(
  applied: AppliedProjectDefaults,
): DesktopJsonValue {
  return {
    ...applied,
    picked: { ...applied.picked },
    replaced: applied.replaced === null ? null : { ...applied.replaced },
  };
}

export function sameLandingProjectBinding(
  left: LandingProjectBinding | undefined,
  right: LandingProjectBinding | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.projectId === right.projectId &&
    left.context?.projectId === right.context?.projectId &&
    left.context?.hash === right.context?.hash &&
    sameAppliedDefaults(left.applied, right.applied)
  );
}

function sameAppliedDefaults(
  left: AppliedProjectDefaults | undefined,
  right: AppliedProjectDefaults | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.hostId === right.hostId &&
    left.harnessId === right.harnessId &&
    left.model === right.model &&
    left.reasoningEffort === right.reasoningEffort &&
    left.permissionMode === right.permissionMode &&
    left.picked.model === right.picked.model &&
    left.picked.reasoningEffort === right.picked.reasoningEffort &&
    left.picked.permissionMode === right.picked.permissionMode &&
    // Set once, with the record.
    left.replaced?.harnessId === right.replaced?.harnessId &&
    left.replaced?.model === right.replaced?.model
  );
}
