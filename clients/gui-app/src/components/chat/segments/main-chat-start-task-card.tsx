import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useStore } from "zustand";
import { deriveStartBriefCollapsibleKey } from "@/components/chat/chat-collapsible-key";
import { useOpenProjectMainChat } from "@/hooks/projects/use-open-project-main-chat";
import { useProjectComputerLabel } from "@/hooks/projects/use-project-computer-label";
import {
  useDismissProjectTaskStartMutation,
  useStartProjectTaskMutation,
} from "@/hooks/projects/use-start-project-task-mutation";
import {
  selectMutationVariables,
  useMutationStateOf,
} from "@/hooks/use-mutation-state-of";
import type { TraycerStartTask } from "@/markdown/traycer-start-task";
import type { Project, ProjectMainChat } from "@/lib/projects/project-model";
import { projectTaskStartId } from "@/lib/projects/start-project-task";
import {
  mainChatRunSettings,
  projectTaskDetails,
  startTaskReplyWithBlock,
  type StartTaskReply,
} from "@/lib/projects/start-task-reply";
import {
  isStartTaskReplyFinal,
  startTaskOutcomeKey,
} from "@/lib/projects/start-task-turn-watch";
import { useExistingChatSessionHandle } from "@/lib/registries/chat-session-registry";
import { projectMutationKeys } from "@/lib/query-keys";
import type { ChatSessionStoreHandle } from "@/stores/chats/chat-session-store";
import {
  useChatCollapsibleTileInstanceId,
  useChatFindForcedOpen,
  useSetChatFindForcedOpen,
} from "@/stores/chats/chat-find-force-store-context";
import {
  useProjectTaskStart,
  type ProjectTaskStart,
} from "@/stores/projects/project-task-starts-store";
import {
  NO_MAIN_CHAT_TURNS,
  useStartTaskTurnsStore,
  type MainChatTurns,
} from "@/stores/projects/start-task-turns-store";
import { StartTaskCardView, type StartTaskCardState } from "./start-task-card";

/** How often a shown card looks again at a request still starting. */
const LOOK_AGAIN_MS = 30_000;

interface MainChatStartTaskCardProps {
  readonly project: Project;
  readonly blockId: string;
  readonly partId: string;
  readonly task: TraycerStartTask;
}

export function MainChatStartTaskCard(
  props: MainChatStartTaskCardProps,
): ReactNode {
  const { mainChat } = props.project;
  if (mainChat === null) return null;
  return <CardOfMainChat {...props} mainChat={mainChat} />;
}

function CardOfMainChat(
  props: MainChatStartTaskCardProps & { readonly mainChat: ProjectMainChat },
): ReactNode {
  const { mainChat } = props;
  const handle = useExistingChatSessionHandle(
    mainChat.taskId,
    mainChat.chatId,
    mainChat.hostId,
  );
  if (handle === null) return null;
  return <CardOfSession {...props} handle={handle} />;
}

function CardOfSession(
  props: MainChatStartTaskCardProps & {
    readonly mainChat: ProjectMainChat;
    readonly handle: ChatSessionStoreHandle;
  },
): ReactNode {
  const { project, blockId, partId, mainChat, handle } = props;
  const messages = useStore(handle.store, (state) => state.messages);
  const activeTurn = useStore(handle.store, (state) => state.activeTurn);
  const events = useStore(handle.store, (state) => state.events);
  const connectionStatus = useStore(
    handle.store,
    (state) => state.connectionStatus,
  );
  const lastSendSnapshotRevision = useStore(
    handle.store,
    (state) => state.lastSendSnapshotRevision,
  );
  const settings = useStore(handle.store, mainChatRunSettings);
  const seen = useStartTaskTurnsStore(
    (state) => state.byChatId.get(mainChat.chatId) ?? NO_MAIN_CHAT_TURNS,
  );
  const computerLabel = useProjectComputerLabel();
  const brief = useBriefFold(blockId, partId);
  const openTask = useOpenProjectMainChat();
  const reply = useMemo(
    () => startTaskReplyWithBlock(messages, blockId),
    [messages, blockId],
  );
  const request = reply?.requests.find(
    (candidate) =>
      candidate.textBlockId === blockId && candidate.partId === partId,
  );
  const chat = {
    messages,
    activeTurn,
    events,
    connectionStatus,
    lastSendSnapshotRevision,
  };
  // Nothing is asked for under an id the reply will not keep.
  const final =
    reply !== null &&
    request !== undefined &&
    isStartTaskReplyFinal(
      reply,
      seen.turns.get(reply.turnKey) ?? null,
      chat,
    );
  const details = useMemo(
    () =>
      !final || settings === null
        ? null
        : projectTaskDetails({ reply, request, settings }),
    [final, reply, request, settings],
  );
  const requestId =
    details === null
      ? ""
      : projectTaskStartId({ chatId: mainChat.chatId, ...details });
  const stored = useProjectTaskStart(requestId);
  const source = { projectId: project.id, mainChat };
  const start = useStartProjectTaskMutation(source);
  const dismiss = useDismissProjectTaskStartMutation(source);
  const pending = useRequestPending(project.id, details);

  // A record left starting or failed may stand for a task that was made: look
  // for it. A look never makes one.
  const unsettled =
    stored?.status === "starting" || stored?.status === "failed";
  const looked = useRef<string | null>(null);
  const { mutate } = start;
  useEffect(() => {
    if (!unsettled || details === null || looked.current === requestId) return;
    looked.current = requestId;
    mutate({ ...details, asked: "look" });
  }, [details, mutate, requestId, unsettled]);
  // The window starting it may close without saying how it ended.
  const starting = stored?.status === "starting";
  const lookAgain = useEffectEvent(() => {
    if (details !== null) mutate({ ...details, asked: "look" });
  });
  useEffect(() => {
    if (!starting) return;
    const timer = window.setInterval(() => {
      lookAgain();
    }, LOOK_AGAIN_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [starting]);

  // A refusal that could not be stored has only the call's own answer.
  const unrecorded = start.data?.status === "failed" ? start.data : null;
  return (
    <StartTaskCardView
      task={props.task}
      state={
        details === null || request === undefined || reply === null
          ? { kind: "awaiting" }
          : cardState({
              stored: stored ?? unrecorded,
              reply,
              blockIndex: request.blockIndex,
              seen,
              computerLabel: computerLabel(mainChat.hostId),
            })
      }
      briefOpen={brief.open}
      onBriefOpenChange={brief.onOpenChange}
      pending={pending}
      onStart={() => {
        if (details !== null) mutate({ ...details, asked: "click" });
      }}
      onDismiss={() => {
        if (details !== null) dismiss.mutate(details);
      }}
      onOpenTask={() => {
        if (stored?.status === "started") openTask(stored);
      }}
    />
  );
}

/**
 * Whether a call for this request is under way, from any card or the watcher: a
 * second one would wait behind it and run another attempt.
 */
function useRequestPending(
  projectId: string,
  request: { readonly messageId: string; readonly blockIndex: number } | null,
): boolean {
  const starts = useMutationStateOf(
    {
      mutationKey: projectMutationKeys.startTask(projectId),
      status: "pending",
    },
    selectMutationVariables,
  );
  const dismissals = useMutationStateOf(
    {
      mutationKey: projectMutationKeys.dismissTaskStart(projectId),
      status: "pending",
    },
    selectMutationVariables,
  );
  return [...starts, ...dismissals].some(
    (variables) =>
      typeof variables === "object" &&
      variables !== null &&
      "messageId" in variables &&
      "blockIndex" in variables &&
      variables.messageId === request?.messageId &&
      variables.blockIndex === request?.blockIndex,
  );
}

/** The brief is open when the person opened it, or find has a match to show. */
function useBriefFold(blockId: string, partId: string) {
  const tileInstanceId = useChatCollapsibleTileInstanceId();
  const key = useMemo(
    () => deriveStartBriefCollapsibleKey(tileInstanceId, blockId, partId),
    [tileInstanceId, blockId, partId],
  );
  const [openedByPerson, setOpenedByPerson] = useState(false);
  const openedByFind = useChatFindForcedOpen(key);
  const setFindForcedOpen = useSetChatFindForcedOpen();
  const onOpenChange = useCallback(
    (open: boolean) => {
      setOpenedByPerson(open);
      if (!open) setFindForcedOpen(key, false);
    },
    [key, setFindForcedOpen],
  );
  return { open: openedByPerson || openedByFind, onOpenChange };
}

/** Where the request's record says it stands, else what this window saw. */
function cardState(input: {
  readonly stored: ProjectTaskStart | null;
  readonly reply: StartTaskReply;
  readonly blockIndex: number;
  readonly seen: MainChatTurns;
  readonly computerLabel: string;
}): StartTaskCardState {
  const { stored, reply, seen } = input;
  if (stored !== null) {
    switch (stored.status) {
      case "started":
        return {
          kind: "started",
          branches: stored.branches,
          labels: stored.labels,
          unknownLabels: stored.unknownLabels,
          failedLabels: stored.failedLabels,
          filed: stored.filed,
          firstMessage: stored.firstMessage,
        };
      case "failed":
        return { kind: "failed", reason: stored.reason };
      case "starting":
      case "dismissed":
        return { kind: stored.status };
    }
  }
  const turn = seen.turns.get(reply.turnKey);
  if (turn === undefined) {
    return { kind: "waiting", reason: { kind: "app_closed" } };
  }
  if (turn.end === "cut") {
    return { kind: "waiting", reason: { kind: "reply_cut" } };
  }
  if (turn.end === "dropped") {
    return {
      kind: "waiting",
      reason: { kind: "disconnected", computerLabel: input.computerLabel },
    };
  }
  const outcome = seen.outcomes.get(
    startTaskOutcomeKey(reply.turnKey, input.blockIndex),
  );
  if (outcome === undefined) return { kind: "starting" };
  return outcome.kind === "failed"
    ? { kind: "failed", reason: outcome.reason }
    : { kind: "waiting", reason: { kind: outcome.reason } };
}
