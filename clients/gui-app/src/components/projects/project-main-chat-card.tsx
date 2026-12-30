import { useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "zustand";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { useComposerToolbarStore } from "@/components/home/hooks/use-composer-toolbar-store";
import { ProjectModelPicker } from "@/components/projects/project-model-picker";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useEffectiveHostId } from "@/hooks/host/use-effective-host-id";
import { useHostClientForHostId } from "@/hooks/host/use-host-client-for-host-id";
import { useProjectComputerLabel } from "@/hooks/projects/use-project-computer-label";
import { useIsMutatingOf } from "@/hooks/use-mutation-state-of";
import { useStartProjectMainChatMutation } from "@/hooks/projects/use-start-project-main-chat-mutation";
import { buildChatRunSettings } from "@/lib/composer/chat-run-settings";
import { fallbackSeedSource } from "@/lib/composer/composer-seed-source";
import { mainChatSeedSettings } from "@/lib/projects/main-chat-settings";
import type { HostRpcRegistry } from "@/lib/host";
import {
  PROJECT_TASKS_MAX_COUNT,
  type Project,
} from "@/lib/projects/project-model";
import { projectMutationKeys } from "@/lib/query-keys";
import {
  selectGlobalLastRunSettings,
  useComposerRunSettingsStore,
} from "@/stores/composer/composer-run-settings-store";
import { settingsFromDerived } from "@/stores/composer/composer-toolbar-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

/**
 * Offers to start a project's main chat, on a computer the project has folders
 * on (the current one while it has none). Draws nothing for an archived project
 * or one that has a main chat.
 */
export function ProjectMainChatCard(props: {
  readonly project: Project;
}): ReactNode {
  const { project } = props;
  if (project.archived || project.mainChat !== null) return null;
  return <MainChatStart project={project} />;
}

function MainChatStart(props: { readonly project: Project }): ReactNode {
  const { project } = props;
  return (
    <section
      aria-label="Main chat"
      className="space-y-2 rounded-lg border border-border/60 p-4"
    >
      <h3 className="text-ui-sm font-medium">Main chat</h3>
      <p className="text-ui-sm">
        One chat where you talk about this project. It answers questions itself
        and starts a separate task for each piece of work.
      </p>
      <p className="text-ui-xs text-muted-foreground">
        {project.startTasksAutomatically
          ? "Tasks it starts begin on their own, up to 6 an hour, and use your provider plan."
          : "Tasks it starts wait for you to start them, and use your provider plan."}
      </p>
      <ProjectMainChatStartControls project={project} onCancel={null} />
    </section>
  );
}

/** The computers a main chat can start on, and the one chosen. */
function useStartComputer(project: Project) {
  const currentHostId = useEffectiveHostId();
  const folderHostIds = [
    ...new Set(project.folders.map((folder) => folder.hostId)),
  ];
  let hostIds: readonly string[] = folderHostIds;
  if (hostIds.length === 0 && currentHostId !== null) hostIds = [currentHostId];
  const [picked, setPicked] = useState<string | null>(null);
  const hostId =
    [picked, currentHostId].find(
      (candidate) => candidate !== null && hostIds.includes(candidate),
    ) ??
    hostIds.at(0) ??
    null;
  return { hostIds, hostId, setPicked };
}

/** The agent and model to start with: the project's, over the last used. */
function useStartModelStore(
  project: Project,
  hostId: string | null,
  client: HostClient<HostRpcRegistry> | null,
) {
  const lastUsed = useComposerRunSettingsStore((state) =>
    selectGlobalLastRunSettings(state, hostId),
  );
  const permission = useSettingsStore((state) => state.defaultPermission);
  const selection = useSettingsStore((state) => state.defaultSelection);
  const reasoning = useSettingsStore((state) => state.defaultReasoning);
  const serviceTier = useSettingsStore((state) => state.defaultServiceTier);
  const seed = useMemo(
    () =>
      mainChatSeedSettings(
        project.defaults,
        lastUsed ??
          buildChatRunSettings({
            selection,
            permission,
            reasoning,
            serviceTier,
            ultracode: false,
          }),
      ),
    [project.defaults, lastUsed, selection, permission, reasoning, serviceTier],
  );
  const hostClient = hostId === null ? null : client;
  // Its host id is `null`, so a pick made on it is never remembered as the
  // last used one.
  return useComposerToolbarStore(
    null,
    fallbackSeedSource(seed, hostClient),
    null,
    {
      hostClient,
      hostId: null,
      chatLineCarriesAutoMode: null,
      ultracodeCarried: false,
      stagedSurfaceKey: null,
      sendsToRestingSandbox: false,
    },
  );
}

/**
 * Picks a computer, agent and model and starts the project's main chat there.
 * A chat the project already has stays its main chat until the new one exists.
 */
export function ProjectMainChatStartControls(props: {
  readonly project: Project;
  /** Gives up on starting one; `null` draws no way to. */
  readonly onCancel: (() => void) | null;
}): ReactNode {
  const { project, onCancel } = props;
  const computerLabel = useProjectComputerLabel();
  const { hostIds, hostId, setPicked } = useStartComputer(project);
  const client = useHostClientForHostId(hostId);
  const store = useStartModelStore(project, hostId, client);
  const harnessId = useStore(store, (state) => state.selection.harnessId);
  const model = useStore(store, (state) => state.selection.modelSlug);
  const effortId = useStore(store, (state) => state.reasoning);
  const queryClient = useQueryClient();
  const startMainChat = useStartProjectMainChatMutation({
    projectId: project.id,
    client,
  });
  // Counted across mounts: a start outlives this card when the tab is left,
  // and the card that comes back must not start a second one.
  const mutationKey = projectMutationKeys.startMainChat(project.id);
  const starting = useIsMutatingOf({ mutationKey }) > 0;
  const full = project.tasks.length >= PROJECT_TASKS_MAX_COUNT;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-ui-xs text-muted-foreground">Runs on</span>
      <Select
        value={hostId ?? ""}
        onValueChange={setPicked}
        disabled={starting}
      >
        <SelectTrigger size="sm" aria-label="Computer">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {hostIds.map((id) => (
            <SelectItem key={id} value={id}>
              {computerLabel(id)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <ProjectModelPicker
        store={store}
        hostId={hostId}
        choice={model.length === 0 ? null : { harnessId, model, effortId }}
        emptyLabel="Choose a model"
        disabled={hostId === null || starting}
      />
      <Button
        type="button"
        size="sm"
        className="ms-auto"
        disabled={
          hostId === null ||
          client === null ||
          model.length === 0 ||
          full ||
          starting
        }
        onClick={() => {
          // Asked of the cache, not of the render: a second click can land
          // before the button reads as disabled.
          if (queryClient.isMutating({ mutationKey }) > 0) return;
          if (hostId === null) return;
          startMainChat.mutate({
            hostId,
            settings: settingsFromDerived(store.getState()),
          });
        }}
      >
        {starting ? (
          <AgentSpinningDots
            className={undefined}
            testId={undefined}
            variant="dots"
          />
        ) : null}
        Start main chat
      </Button>
      {onCancel === null ? null : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={starting}
          onClick={onCancel}
        >
          Cancel
        </Button>
      )}
      {full ? (
        <p className="w-full text-ui-xs text-muted-foreground">
          This project is full. Remove a task from it first.
        </p>
      ) : null}
    </div>
  );
}
