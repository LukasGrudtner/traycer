/**
 * The run settings of a task started from code: the project's defaults, and
 * the main chat's own for what they leave unset.
 */
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { getNegotiatedHostMethodVersion } from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";

import {
  autoModeOfferableHere,
  normalizePermissionMode,
  type HarnessOption,
  type ModelOption,
} from "@/components/home/data/landing-options";
import type { HostRpcRegistry } from "@/lib/host";
import { CATALOG_LIST_RESPONSE_TIMEOUT_MS } from "@/lib/host-rpc-policy/catalog-list-response-timeout";
import { NOTHING_PICKED } from "@/lib/projects/landing-project-binding";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";
import {
  blankAppliedDefaults,
  projectDraftWrite,
  projectModelAvailability,
  projectModelPick,
} from "@/lib/projects/project-run-defaults";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";

type TaskStartSettings =
  | { readonly kind: "ready"; readonly settings: ChatRunSettings }
  | Failed;

interface Failed {
  readonly kind: "failed";
  readonly reason: string;
}

/** What the computer lists for the project's default agent. */
interface DefaultAgentCatalog {
  readonly kind: "read";
  readonly harnesses: ReadonlyArray<HarnessOption>;
  /** `undefined` when the defaults name no agent, or one it cannot run. */
  readonly models: ReadonlyArray<ModelOption> | undefined;
}

export async function taskStartSettings(input: {
  readonly client: HostClient<HostRpcRegistry>;
  readonly defaults: ProjectTaskDefaults | null;
  readonly hostId: string;
  readonly computer: string;
  /** The main chat's current settings. */
  readonly mainChat: ChatRunSettings;
}): Promise<TaskStartSettings> {
  const { client, defaults, hostId, computer, mainChat } = input;
  if (
    defaults === null ||
    (defaults.harnessId === null && defaults.permissionMode === null)
  ) {
    return { kind: "ready", settings: mainChat };
  }
  const catalog = await readCatalog(client, computer, defaults.harnessId);
  if (catalog.kind === "failed") return catalog;
  return defaultedSettings({
    defaults,
    catalog,
    hostId,
    computer,
    mainChat,
  });
}

async function readCatalog(
  client: HostClient<HostRpcRegistry>,
  computer: string,
  harnessId: ProjectTaskDefaults["harnessId"],
): Promise<DefaultAgentCatalog | Failed> {
  const unread: Failed = {
    kind: "failed",
    reason: `Could not read the agents on ${computer}.`,
  };
  const listed = await client
    .request("agent.gui.listHarnesses", {})
    .catch(() => null);
  if (listed === null) return unread;
  const { harnesses } = listed;
  const agent = harnesses.find((entry) => entry.id === harnessId);
  if (harnessId === null || agent === undefined) {
    return { kind: "read", harnesses, models: undefined };
  }
  if (!agent.available) {
    return agent.availabilityPending
      ? {
          kind: "failed",
          reason: `${computer} is still checking ${agent.label}. Try again.`,
        }
      : { kind: "read", harnesses, models: undefined };
  }
  const listedModels = await client
    .requestWithResponseTimeout(
      "agent.gui.listModels",
      { harnessId, workingDirectory: null },
      CATALOG_LIST_RESPONSE_TIMEOUT_MS,
    )
    .catch(() => null);
  return listedModels === null
    ? unread
    : { kind: "read", harnesses, models: listedModels.models };
}

/** The defaults over the main chat's settings, if the computer has them. */
function defaultedSettings(input: {
  readonly defaults: ProjectTaskDefaults;
  readonly catalog: DefaultAgentCatalog;
  readonly hostId: string;
  readonly computer: string;
  readonly mainChat: ChatRunSettings;
}): TaskStartSettings {
  const { defaults, hostId, computer, mainChat } = input;
  const { harnesses, models } = input.catalog;
  const { harnessId } = defaults;
  const memory = useComposerHarnessMemoryStore.getState();
  const sameAgent = harnessId === null || harnessId === mainChat.harnessId;
  const profileId = sameAgent
    ? mainChat.profileId
    : memory.resolveLastProfile(hostId, harnessId);
  const availability = projectModelAvailability({
    defaults,
    catalog: { failed: false, harnesses, models, profileId },
    rememberedModel: sameAgent
      ? mainChat.model
      : memory.resolveHarnessSwitch(hostId, harnessId).modelSlug,
  });
  if (availability.kind !== "available" && availability.kind !== "unnamed") {
    return unavailable(defaults, harnesses, computer);
  }
  const hostKnowsAutoMode = autoModeOfferableHere(
    getNegotiatedHostMethodVersion(hostId, "agent.gui.listHarnesses"),
    null,
  );
  const written = projectDraftWrite({
    current: mainChat,
    defaults,
    pick:
      availability.kind === "available"
        ? projectModelPick({
            defaults,
            harnessId: availability.harnessId,
            model: availability.model,
            current: mainChat,
            remembered: memory.resolveModelSelection(
              hostId,
              availability.harnessId,
              availability.model.slug,
            ),
            profileId,
          })
        : null,
    record: blankAppliedDefaults(hostId, null, mainChat),
    picked: NOTHING_PICKED,
    harnesses,
    hostKnowsAutoMode,
  });
  const settings = written?.settings ?? mainChat;
  return {
    kind: "ready",
    // The main chat's permission mode may be one the other agent lacks.
    settings: {
      ...settings,
      permissionMode: normalizePermissionMode(
        settings.permissionMode,
        harnesses.find((entry) => entry.id === settings.harnessId)
          ?.supportedPermissionModes ?? null,
        hostKnowsAutoMode,
      ),
    },
  };
}

/** Names the default the computer lacks. */
function unavailable(
  defaults: ProjectTaskDefaults,
  harnesses: ReadonlyArray<HarnessOption>,
  computer: string,
): Failed {
  const agent = harnesses.find((entry) => entry.id === defaults.harnessId);
  const name =
    agent?.label ?? defaults.harnessId ?? "The project's default agent";
  const what =
    defaults.model !== null && agent?.available === true
      ? `${name} with the model ${defaults.model}`
      : name;
  return {
    kind: "failed",
    reason: `${what} is not available on ${computer}. Change the project's defaults or set it up there.`,
  };
}
