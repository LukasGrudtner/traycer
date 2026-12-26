import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import { useComposerToolbarStore } from "@/components/home/hooks/use-composer-toolbar-store";
import { fallbackSeedSource } from "@/lib/composer/composer-seed-source";
import type { HostRpcRegistry } from "@/lib/host";
import type { ComposerToolbarStore } from "@/stores/composer/composer-toolbar-store";

/**
 * A toolbar store of a project's own, for its model picker. Its host id is
 * `null`, so a pick made on it is never remembered as the last used one.
 */
export function useProjectModelStore(
  client: HostClient<HostRpcRegistry> | null,
  seed: ChatRunSettings | null,
  onSettingsChange: ((settings: ChatRunSettings) => void) | null,
): ComposerToolbarStore {
  return useComposerToolbarStore(
    null,
    fallbackSeedSource(seed, client),
    onSettingsChange,
    {
      hostClient: client,
      hostId: null,
      tuiOnly: false,
      chatLineCarriesAutoMode: null,
      ultracodeCarried: false,
      stagedSurfaceKey: null,
      sendsToRestingSandbox: false,
    },
  );
}
