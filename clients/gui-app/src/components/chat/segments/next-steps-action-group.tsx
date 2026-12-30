import type { TriedEvent } from "@traycer/protocol/persistence/epic/outside-conversation";
import { ArrowRight, Check, Copy } from "lucide-react";
import { useCallback } from "react";
import { ChatSendButton } from "@/components/chat/chat-send-button";
import { useChatSendOffReason } from "@/components/chat/chat-send-off-reason-context";
import { Button } from "@/components/ui/button";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import { useOrganization } from "@/hooks/organization/organization-context";
import { useTaskClose } from "@/hooks/tasks/use-task-close";
import { useClipboardCopy } from "@/hooks/ui/use-clipboard-copy";
import type { ImageBytes } from "@/lib/attachments/image-bytes";
import type { ComposerFileAttachmentAttrs } from "@/lib/composer/file-attachments";
import { MARK_DONE_NEXT_STEP } from "@/lib/composer/task-instructions-block";
import { isEditableRole } from "@/lib/epic-permissions";
import { useEpicPermissionRole } from "@/lib/epic-selectors";
import type { TraycerNextStepOption } from "@/markdown/traycer-next-steps";
import { reportableErrorToast } from "@/lib/reportable-error-toast";
import { SPOKEN_CONTROL_ATTR } from "@/lib/speech/spoken-reply-dom";
import { cn } from "@/lib/utils";
import { useMaybeOpenEpicHandle } from "@/providers/use-open-epic-handle";

export interface NextStepSend extends TraycerNextStepOption {
  /** Sent after the prompt. */
  readonly file?:
    | {
        readonly attrs: ComposerFileAttachmentAttrs;
        readonly bytes: ImageBytes;
      }
    | undefined;
  /** The past event the prompt has the bot try. */
  readonly tried?: TriedEvent | undefined;
}

export interface NextStepActionHandler {
  readonly canSend: boolean;
  /**
   * Whether it was sent. A promise where the chat first sees to the file or asks
   * the person, which settles with the answer.
   */
  readonly onSend: (step: NextStepSend) => boolean | Promise<boolean>;
}

interface NextStepsActionGroupProps {
  readonly blockId: string;
  readonly options: ReadonlyArray<TraycerNextStepOption>;
  readonly complete: boolean;
  readonly lockedOptionIds: ReadonlySet<string>;
  readonly actionHandler: NextStepActionHandler | null;
  readonly onLockOption: (blockId: string, optionId: string) => void;
  /**
   * The rows' corner when they stand beside a shape whose corner they match
   * (a bot's bubble); `null` keeps the button's own.
   */
  readonly rowCorner: string | null;
  /** The find unit the steps are, `null` for steps inside a message's own. */
  readonly findUnitId: string | null;
}

const COPIED_RESET_MS = 1600;

const handleCopyError = (): void => {
  reportableErrorToast("Couldn't copy to clipboard.", undefined, {
    title: "Could not copy to clipboard",
    message: null,
    code: null,
    source: "Clipboard",
  });
};

export function NextStepsActionGroup(props: NextStepsActionGroupProps) {
  const actionHandler = props.actionHandler;
  const sendOffReason = useChatSendOffReason();
  // The task the reply belongs to, `null` outside one.
  const epicId = useMaybeOpenEpicHandle()?.epicId ?? null;
  const actionsDisabled =
    !props.complete || actionHandler === null || !actionHandler.canSend;

  return (
    <div
      className="not-prose mt-2 flex flex-col items-stretch gap-2"
      data-testid="traycer-next-steps"
      data-chat-find-unit={props.findUnitId ?? undefined}
      data-next-steps-complete={props.complete ? "true" : "false"}
      data-quote-exclude=""
    >
      {props.options.map((option) => {
        const locked = props.lockedOptionIds.has(option.id);
        const step: NextStepActionProps = {
          option,
          complete: props.complete,
          disabled: actionsDisabled || locked,
          offReason:
            props.complete && actionHandler !== null && !locked
              ? sendOffReason
              : null,
          actionHandler,
          blockId: props.blockId,
          onLockOption: props.onLockOption,
          corner: props.rowCorner,
          mark: null,
        };
        return epicId !== null &&
          actionHandler !== null &&
          option.prompt.trim() === MARK_DONE_NEXT_STEP ? (
          <MarkDoneNextStep key={option.id} epicId={epicId} step={step} />
        ) : (
          <NextStepAction key={option.id} {...step} />
        );
      })}
    </div>
  );
}

interface NextStepActionProps {
  readonly option: TraycerNextStepOption;
  readonly complete: boolean;
  readonly disabled: boolean;
  /** Why it is off, where the person can do something about it. */
  readonly offReason: string | null;
  readonly actionHandler: NextStepActionHandler | null;
  readonly blockId: string;
  readonly onLockOption: (blockId: string, optionId: string) => void;
  readonly corner: string | null;
  /** Set where the step marks the task as done instead of being sent. */
  readonly mark: {
    readonly done: boolean;
    readonly markDone: () => void;
  } | null;
}

interface MarkDoneNextStepProps {
  readonly epicId: string;
  readonly step: NextStepActionProps;
}

/** The "mark done" step, sent like any other where the task cannot be marked. */
function MarkDoneNextStep(props: MarkDoneNextStepProps) {
  return useOrganization() === null ? (
    <NextStepAction {...props.step} />
  ) : (
    <OrganizedMarkDoneNextStep epicId={props.epicId} step={props.step} />
  );
}

function OrganizedMarkDoneNextStep({ epicId, step }: MarkDoneNextStepProps) {
  // The title only names the tab a reopen opens, which this step never does.
  const task = useTaskClose(epicId, "");
  // Marking takes the same role as in the task's menu.
  const canEdit = isEditableRole(useEpicPermissionRole());
  if (!task.markable) return <NextStepAction {...step} />;
  // A dismissed task can still be marked, which moves it to done.
  const done = task.state === "done";
  return (
    <NextStepAction
      {...step}
      // Marking sends nothing, so it waits only on the reply itself, and takes
      // no lock: the task can be reopened and marked again.
      disabled={!step.complete || done || !canEdit || !task.canChange}
      offReason={null}
      mark={{ done, markDone: () => task.requestClose("done") }}
    />
  );
}

function NextStepAction(props: NextStepActionProps) {
  const { option } = props;
  const { copied, copy } = useClipboardCopy({
    resetMs: COPIED_RESET_MS,
    onSuccess: null,
    onError: handleCopyError,
  });
  const handleCopy = useCallback(
    () => copy(option.prompt),
    [copy, option.prompt],
  );
  const copyLabel = copied ? "Copied" : `Copy next step: ${option.prompt}`;

  return (
    <div className="group/next-step relative flex w-full">
      <ChatSendButton
        type="button"
        label={null}
        variant="outline"
        size="sm"
        className={cn(
          "h-auto min-h-7 w-full min-w-0 items-start justify-start whitespace-normal py-2 pr-10 pl-1 text-left",
          props.corner,
        )}
        disabled={props.disabled}
        data-find-include="true"
        offReason={props.offReason}
        // Read aloud with the reply: the label is the step's prose.
        {...{ [SPOKEN_CONTROL_ATTR]: "" }}
        onClick={() => {
          if (props.actionHandler === null || props.disabled) return;
          if (props.mark !== null) {
            props.mark.markDone();
            return;
          }
          if (props.actionHandler.onSend(option) === true) {
            props.onLockOption(props.blockId, option.id);
          }
        }}
      >
        {props.mark?.done === true ? (
          <Check data-icon="inline-start" aria-hidden className="mt-0.5" />
        ) : (
          <ArrowRight data-icon="inline-start" aria-hidden className="mt-0.5" />
        )}
        <span className="min-w-0 whitespace-normal wrap-break-word">
          {option.prompt}
        </span>
      </ChatSendButton>
      <TooltipWrapper
        label={copied ? "Copied" : "Copy next step"}
        side="top"
        sideOffset={undefined}
        align={undefined}
      >
        <Button
          type="button"
          variant="muted"
          size="icon-sm"
          className="pointer-events-none absolute top-1/2 right-1.5 z-10 -translate-y-1/2 bg-muted/80 opacity-0 transition-opacity group-hover/next-step:pointer-events-auto group-hover/next-step:opacity-100 group-focus-within/next-step:pointer-events-auto group-focus-within/next-step:opacity-100 hover:bg-muted focus-visible:pointer-events-auto focus-visible:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
          disabled={!props.complete}
          aria-label={copyLabel}
          onClick={handleCopy}
        >
          {copied ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
        </Button>
      </TooltipWrapper>
    </div>
  );
}
