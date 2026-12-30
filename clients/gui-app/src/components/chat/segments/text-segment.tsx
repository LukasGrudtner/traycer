import { useCallback, useMemo, useState, type ComponentType } from "react";
import { parseTraycerReplyMarkdown } from "@/markdown/traycer-start-task";
import type { TraycerNextStepsPart } from "@/markdown/traycer-next-steps";
import { useMainChatProject } from "@/hooks/projects/use-main-chat-project";
import { withMemberAdded } from "@/lib/immutable-set";
import { SPOKEN_TEXT_ATTR } from "@/lib/speech/spoken-reply-dom";
import { useOutsideConversation } from "@/components/courier/outside-conversation-context";
import type { AssistantMarkdownImageContext } from "@/stores/composer/chat-store";
import { AgentReferenceMarkdown } from "./agent-reference-markdown";
import {
  AssistantMarkdownImageNode,
  AssistantMarkdownImageProvider,
} from "./assistant-markdown-image";
import {
  NextStepsActionGroup,
  type NextStepActionHandler,
} from "./next-steps-action-group";
import { MainChatStartTaskCard } from "./main-chat-start-task-card";
import { StartTaskWritingView } from "./start-task-card";

interface TextSegmentProps {
  findUnitId: string | null;
  markdown: string;
  isStreaming: boolean;
  nextStepActions: NextStepActionHandler | null;
  imageContext?: AssistantMarkdownImageContext;
}

const ASSISTANT_IMAGE_COMPONENTS: Record<
  string,
  ComponentType<Record<string, unknown>>
> = {
  img: AssistantMarkdownImageNode as ComponentType<Record<string, unknown>>,
};

function nextStepOptionLockKey(blockId: string, optionId: string): string {
  return `${blockId}:${optionId}`;
}

export function TextSegment(props: TextSegmentProps) {
  return <ReplyTextSegment {...props} startTaskBlockId={null} />;
}

/**
 * {@link TextSegment} for a turn's own reply. `startTaskBlockId` is the text
 * block's id, so that a main chat's start blocks paint as cards; `null` for
 * text that is not the agent's own, where a block is ordinary text.
 */
export function ReplyTextSegment(
  props: TextSegmentProps & { readonly startTaskBlockId: string | null },
) {
  const { startTaskBlockId } = props;
  const mainChat = useMainChatProject();
  const imageContext = props.imageContext ?? null;
  const markdownComponents =
    imageContext === null ? null : ASSISTANT_IMAGE_COMPONENTS;
  const readStartTasks = startTaskBlockId !== null && mainChat !== null;
  const parts = useMemo(
    () =>
      parseTraycerReplyMarkdown(
        props.markdown,
        props.isStreaming,
        readStartTasks,
      ),
    [props.isStreaming, props.markdown, readStartTasks],
  );
  const [lockedOptionKeys, setLockedOptionKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const lockOption = useCallback((blockId: string, optionId: string) => {
    setLockedOptionKeys((current) =>
      withMemberAdded(current, nextStepOptionLockKey(blockId, optionId)),
    );
  }, []);

  return (
    <AssistantMarkdownImageProvider context={imageContext}>
      <div
        data-chat-find-unit={props.findUnitId ?? undefined}
        {...{ [SPOKEN_TEXT_ATTR]: "" }}
        className="text-ui leading-7 text-foreground"
      >
        {parts.map((part) => {
          if (part.kind === "start_task_writing") {
            return <StartTaskWritingView key={part.id} title={part.title} />;
          }
          if (part.kind === "start_task") {
            return mainChat === null || startTaskBlockId === null ? null : (
              <MainChatStartTaskCard
                key={part.id}
                project={mainChat}
                blockId={startTaskBlockId}
                partId={part.id}
                task={part.task}
              />
            );
          }
          return (
            <TextSegmentPart
              key={part.id}
              part={part}
              lockedOptionKeys={lockedOptionKeys}
              isStreaming={props.isStreaming}
              nextStepActions={props.nextStepActions}
              onLockOption={lockOption}
              markdownComponents={markdownComponents}
              imageRendering={imageContext === null ? "standard" : "assistant"}
            />
          );
        })}
      </div>
    </AssistantMarkdownImageProvider>
  );
}

interface TextSegmentPartProps {
  readonly part: TraycerNextStepsPart;
  readonly lockedOptionKeys: ReadonlySet<string>;
  readonly isStreaming: boolean;
  readonly nextStepActions: NextStepActionHandler | null;
  readonly onLockOption: (blockId: string, optionId: string) => void;
  readonly markdownComponents: Record<
    string,
    ComponentType<Record<string, unknown>>
  > | null;
  readonly imageRendering: "assistant" | "standard";
}

function TextSegmentPart(props: TextSegmentPartProps) {
  const { part } = props;
  // In an open conversation the answer is as small as the fields over it.
  const inConversation = useOutsideConversation();
  if (part.kind === "markdown") {
    return (
      <AgentReferenceMarkdown
        isStreaming={props.isStreaming}
        markdown={part.markdown}
        proseSize={inConversation ? "compact" : "normal"}
        quotable
        components={props.markdownComponents}
        imageRendering={props.imageRendering}
      />
    );
  }

  const lockedOptionIds = new Set(
    part.options
      .filter((option) =>
        props.lockedOptionKeys.has(nextStepOptionLockKey(part.id, option.id)),
      )
      .map((option) => option.id),
  );

  // Own the gap above next-steps. Body markdown and next-steps prose are
  // separate `.md-prose` trees, and the Tailmark first/last margin zeroing in
  // `index.css` collapses the trailing margin of the body (often a `---` rule)
  // plus the leading margin of this prose - without this wrapper they stick.
  // `first:mt-0` keeps a message that is only next-steps flush at the top.
  return (
    <div className="mt-4 first:mt-0">
      {part.prose.length === 0 ? null : (
        <AgentReferenceMarkdown
          isStreaming={props.isStreaming}
          markdown={part.prose}
          proseSize="normal"
          quotable
          components={props.markdownComponents}
          imageRendering={props.imageRendering}
        />
      )}
      <NextStepsActionGroup
        blockId={part.id}
        options={part.options}
        complete={part.complete}
        lockedOptionIds={lockedOptionIds}
        actionHandler={props.nextStepActions}
        onLockOption={props.onLockOption}
        // Inside a bubble when there is one, whose own rule is a smaller,
        // concentric corner (`COURIER_BOT_BUBBLE`).
        rowCorner={null}
        findUnitId={null}
      />
    </div>
  );
}
