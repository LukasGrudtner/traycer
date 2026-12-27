import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";

/**
 * What a project's main chat is offered to run with: the project's defaults,
 * and `base` for what they leave open. A model, effort or account of `base`
 * only carries over to the agent and model it belongs to.
 */
export function mainChatSeedSettings(
  defaults: ProjectTaskDefaults | null,
  base: ChatRunSettings,
): ChatRunSettings {
  if (defaults === null) return base;
  const harnessId = defaults.harnessId ?? base.harnessId;
  const sameAgent = harnessId === base.harnessId;
  const model = defaults.model ?? (sameAgent ? base.model : "");
  const sameModel = sameAgent && model === base.model;
  return {
    ...base,
    harnessId,
    model,
    permissionMode: defaults.permissionMode ?? base.permissionMode,
    reasoningEffort:
      defaults.reasoningEffort ?? (sameModel ? base.reasoningEffort : null),
    serviceTier: sameModel ? base.serviceTier : null,
    profileId: sameAgent ? base.profileId : null,
  };
}
