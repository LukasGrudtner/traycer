import { useMemo, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import { ProjectModelPicker } from "@/components/projects/project-model-picker";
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
import { useProjectModelStore } from "@/hooks/projects/use-project-model-store";
import { buildChatRunSettings } from "@/lib/composer/chat-run-settings";
import { mainChatSeedSettings } from "@/lib/projects/main-chat-settings";
import type { Project } from "@/lib/projects/project-model";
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
  readonly onStart: (start: {
    readonly hostId: string;
    readonly settings: ChatRunSettings;
  }) => void;
}): ReactNode {
  const { project } = props;
  if (project.archived || project.mainChat !== null) return null;
  return <MainChatStart project={project} onStart={props.onStart} />;
}

function MainChatStart(props: {
  readonly project: Project;
  readonly onStart: (start: {
    readonly hostId: string;
    readonly settings: ChatRunSettings;
  }) => void;
}): ReactNode {
  const { project } = props;
  const currentHostId = useEffectiveHostId();
  const computerLabel = useProjectComputerLabel();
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

  const client = useHostClientForHostId(hostId);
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
  const store = useProjectModelStore(
    hostId === null ? null : client,
    seed,
    null,
  );
  const harnessId = useStore(store, (state) => state.selection.harnessId);
  const model = useStore(store, (state) => state.selection.modelSlug);
  const effortId = useStore(store, (state) => state.reasoning);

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
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ui-xs text-muted-foreground">Runs on</span>
        <Select value={hostId ?? ""} onValueChange={setPicked}>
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
          disabled={hostId === null}
        />
        <Button
          type="button"
          size="sm"
          className="ms-auto"
          disabled={hostId === null || model.length === 0}
          onClick={() => {
            if (hostId === null) return;
            props.onStart({
              hostId,
              settings: settingsFromDerived(store.getState()),
            });
          }}
        >
          Start main chat
        </Button>
      </div>
    </section>
  );
}
