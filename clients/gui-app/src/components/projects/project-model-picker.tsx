import { useRef, type ReactNode } from "react";
import { useStore } from "zustand";
import { ChevronDown } from "lucide-react";
import type { GuiHarnessId } from "@traycer/protocol/host/agent/shared";
import { HarnessIcon } from "@/components/home/pickers/harness-icon";
import {
  HarnessModelPicker,
  type HarnessModelPickerEmbedding,
} from "@/components/home/pickers/harness-model-picker";
import { harnessLabel } from "@/components/settings/panels/fallback/fallback-harness-label";
import { Button } from "@/components/ui/button";
import type { ComposerToolbarStore } from "@/stores/composer/composer-toolbar-store";

/** The agent and model a project's picker button names. */
interface ProjectModelChoice {
  readonly harnessId: GuiHarnessId;
  readonly model: string;
  readonly effortId: string | null;
}

const MAX_MODE_CONTEXT = { kind: "chat", tuple: null } as const;

/** The composer's model picker behind a project's own button. */
export function ProjectModelPicker(props: {
  readonly store: ComposerToolbarStore;
  /** The computer whose agents and models are listed. */
  readonly hostId: string | null;
  /** `null` while there is none to name. */
  readonly choice: ProjectModelChoice | null;
  /** What the button says while there is no choice. */
  readonly emptyLabel: string;
  readonly disabled: boolean;
}): ReactNode {
  const { store, hostId, choice } = props;
  const listed = useStore(store, (state) => state.selectedModel);
  const shown = listed?.slug === choice?.model ? listed : null;
  const effort = shown?.supportedReasoningEfforts.find(
    (entry) => entry.id === choice?.effortId,
  );
  const openRef = useRef<(() => void) | null>(null);
  const embedding: HarnessModelPickerEmbedding = {
    trigger: (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-w-0"
        disabled={props.disabled}
      >
        {choice === null ? (
          props.emptyLabel
        ) : (
          <>
            <HarnessIcon harnessId={choice.harnessId} className={undefined} />
            <span className="sr-only">{harnessLabel(choice.harnessId)}</span>
            <span className="truncate">
              {shown?.label ?? choice.model}
              {effort === undefined ? null : ` · ${effort.label}`}
            </span>
          </>
        )}
        <ChevronDown aria-hidden />
      </Button>
    ),
    // A provider switch lands on that provider's default model, not the one
    // last used in a chat.
    providerSwitchModel: (next) =>
      choice !== null && next === choice.harnessId ? choice.model : "",
    selectionMarked: choice !== null,
    openRef,
    closeRef: null,
    followSelectionRef: null,
    onOpenChange: null,
    footer: null,
  };
  return (
    <HarnessModelPicker
      withUltracode={false}
      store={store}
      maxModeContext={MAX_MODE_CONTEXT}
      withServiceTier={false}
      withReasoning
      tuiOnly={false}
      lockedHarnessId={null}
      disabled={props.disabled}
      // The composer's shortcut and palette command are not this picker's.
      registerActivation={false}
      createProfileHostId={hostId}
      runTargetHostId={hostId}
      terminalLoginSurface={null}
      labelDisplay="model-only"
      profileAdmission={null}
      embedding={embedding}
    />
  );
}
