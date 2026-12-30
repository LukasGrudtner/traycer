/**
 * Sees that every started task's first message reaches its agent, with no tab
 * open on the task: New Task's re-send, run by the same driver its chat tile
 * runs, over a chat session held here until the host says what became of the
 * message or that the task or its chat is gone.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useStore } from "zustand";

import { useInitialChatHandoffDriver } from "@/hooks/chats/use-initial-chat-handoff-driver";
import {
  useSupplyMessageFiles,
  type ChatFilesSupply,
} from "@/hooks/composer/use-supply-message-files";
import { useHostClientForHostId } from "@/hooks/host/use-host-client-for-host-id";
import { useHostQuery } from "@/hooks/host/use-host-query";
import { taskContextVerdict } from "@/lib/epics/epic-existence-poll";
import { useEpicParked } from "@/lib/epics/epic-parking";
import type { HostRpcRegistry } from "@/lib/host";
import { cloudVerdictPreflight } from "@/lib/host/cloud-verdict-preflight";
import { projectTaskMessageId } from "@/lib/projects/start-project-task";
import { useChatSessionHandleForContainer } from "@/lib/registries/chat-session-registry";
import { useAuthStore } from "@/stores/auth/auth-store";
import type {
  ChatSessionState,
  ChatSessionStoreHandle,
} from "@/stores/chats/chat-session-store";
import {
  selectInitialChatHandoff,
  useInitialChatHandoffStore,
  type InitialChatHandoffScope,
} from "@/stores/epics/initial-chat-handoff-store";
import {
  settleTaskStartFirstMessage,
  useUnconfirmedTaskStarts,
  type UnconfirmedTaskStart,
} from "@/stores/projects/project-task-starts-store";
import { queueEditOpenForChat } from "@/stores/worktree/worktree-intent-staging-store";

/** How often a held task is looked for again. */
const TASK_CHECK_INTERVAL_MS = 60_000;

/** How the host ends the stream of a chat it no longer has. */
const CHAT_NOT_VISIBLE_CODE = "CHAT_NOT_VISIBLE";

/** Mount once, app-wide. It draws nothing. */
export function ProjectTaskFirstMessages(): ReactNode {
  const userId = useAuthStore((state) => state.profile?.userId ?? null);
  return useUnconfirmedTaskStarts(userId).map((start) => (
    <FirstMessageTask key={start.requestId} start={start} />
  ));
}

/** Holds the chat of a task looked for first, and not of one that is gone. */
function FirstMessageTask(props: {
  readonly start: UnconfirmedTaskStart;
}): ReactNode {
  const { requestId, taskId, hostId } = props.start;
  const userId = useAuthStore((state) => state.profile?.userId ?? null);
  const client = useHostClientForHostId(hostId);
  const lookup = useHostQuery<HostRpcRegistry, "epic.getTaskContexts">({
    client,
    method: "epic.getTaskContexts",
    params: { taskIds: [taskId] },
    cacheKeyIdentity: [userId],
    preflight: cloudVerdictPreflight("epic.getTaskContexts"),
    // A cached "found" may be older than the task's deletion.
    options: { staleTime: 0, refetchOnMount: "always", poll: false },
  });
  // The task may be deleted while its chat is held.
  const { refetch } = lookup;
  useEffect(() => {
    if (client === null) return;
    const timer = window.setInterval(() => {
      void refetch();
    }, TASK_CHECK_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [client, refetch]);
  const absent =
    lookup.data !== undefined &&
    taskContextVerdict(lookup.data, taskId) === "absent";
  // One "absent" can be wrong, and giving up is for good: the next lookup has
  // to say it too.
  const firstAbsentAt = useRef<number | null>(null);
  const { isFetchedAfterMount } = lookup;
  // Read only while absent, so that a repeated "found" draws nothing.
  const absentAt = absent ? lookup.dataUpdatedAt : null;
  useEffect(() => {
    if (!isFetchedAfterMount) return;
    if (absentAt === null) {
      firstAbsentAt.current = null;
      return;
    }
    // Not `??=`, which the React Compiler cannot lower.
    if (firstAbsentAt.current === null) firstAbsentAt.current = absentAt;
    if (firstAbsentAt.current === absentAt) return;
    dropHandoff(
      { hostId, userId, epicId: taskId },
      projectTaskMessageId(requestId),
    );
    settleTaskStartFirstMessage(requestId, "taskGone");
  }, [absentAt, hostId, isFetchedAfterMount, requestId, taskId, userId]);
  const [chatGone, setChatGone] = useState(false);
  const parked = useEpicParked(taskId);
  // Parking disposes the task's chat sessions under their holders, so each
  // edge takes a new one.
  return isFetchedAfterMount && !absent && !chatGone ? (
    <FirstMessageSession
      key={parked ? "parked" : "awake"}
      start={props.start}
      onChatGone={setChatGone}
    />
  ) : null;
}

/** Drops the task's handoff if it still carries this message. */
function dropHandoff(scope: InitialChatHandoffScope, messageId: string): void {
  const handoffs = useInitialChatHandoffStore.getState();
  if (selectInitialChatHandoff(handoffs, scope)?.messageId === messageId) {
    handoffs.consume(scope);
  }
}

function FirstMessageSession(props: {
  readonly start: UnconfirmedTaskStart;
  readonly onChatGone: (gone: boolean) => void;
}): ReactNode {
  const { taskId, chatId, hostId } = props.start;
  const handle = useChatSessionHandleForContainer(taskId, chatId, hostId, true);
  return handle === null ? null : (
    <FirstMessageDelivery
      handle={handle}
      start={props.start}
      onChatGone={props.onChatGone}
    />
  );
}

function FirstMessageDelivery(props: {
  readonly handle: ChatSessionStoreHandle;
  readonly start: UnconfirmedTaskStart;
  readonly onChatGone: (gone: boolean) => void;
}): ReactNode {
  const { handle, onChatGone } = props;
  const { requestId, taskId, chatId, hostId } = props.start;
  const userId = useAuthStore((state) => state.profile?.userId ?? null);
  const scope = useMemo(
    () => ({ hostId, userId, epicId: taskId }),
    [hostId, userId, taskId],
  );
  const snapshotLoaded = useStore(handle.store, (s) => s.snapshotLoaded);
  // The person can delete the chat and keep the task.
  const notVisible = useStore(
    handle.store,
    (s) => s.fatalClose?.code === CHAT_NOT_VISIBLE_CODE,
  );
  useEffect(() => {
    if (notVisible) onChatGone(true);
  }, [notVisible, onChatGone]);
  // A later chat of the task can take the task's one handoff; leave that one.
  const status = useInitialChatHandoffStore((state) => {
    const handoff = selectInitialChatHandoff(state, scope);
    return handoff?.chatId === chatId ? handoff.status : null;
  });
  // What the task's canvas does once it shows the chat: the chat's snapshot
  // says it exists, so the message may go.
  useEffect(() => {
    if (!snapshotLoaded) return;
    const handoffs = useInitialChatHandoffStore.getState();
    if (status === "pending") handoffs.markChatCreated(scope, chatId);
    if (status === "waitingProjection") handoffs.markWaitingChat(scope);
  }, [chatId, scope, snapshotLoaded, status]);
  const getDraftBlobBridgeSupported = useCallback(
    () => handle.store.getState().draftBlobBridgeSupported,
    [handle.store],
  );
  // The chat's composer draft, which a tile opened on it later reads.
  const draftTarget = useMemo(
    () => ({ resolve: () => ({ epicId: taskId, chatId }) }),
    [chatId, taskId],
  );
  const isQueueEditOpen = useCallback(
    () => queueEditOpenForChat(hostId, taskId, chatId),
    [chatId, hostId, taskId],
  );
  const client = useHostClientForHostId(hostId);
  const supplyMessageFiles = useSupplyMessageFiles();
  const supplyFiles = useCallback<ChatFilesSupply>(
    (content, press) =>
      supplyMessageFiles({
        content,
        target:
          client === null ? null : { hostId, client, epicId: taskId, chatId },
        press,
        signal: null,
        readKept: null,
      }),
    [chatId, client, hostId, supplyMessageFiles, taskId],
  );
  useInitialChatHandoffDriver({
    handle,
    nodeId: chatId,
    scope,
    profileUserId: userId,
    getDraftBlobBridgeSupported,
    draftTarget,
    isQueueEditOpen,
    supplyFiles,
  });
  const messageId = projectTaskMessageId(requestId);
  // A handoff failed earlier says nothing until the chat has been seen: the
  // host may hold the message.
  const rejected = status === "failed" && snapshotLoaded;
  const outcome = useStore(handle.store, (s) =>
    firstMessageOutcome(s, messageId, rejected),
  );
  // After the driver, which puts a rejected message back in the composer first.
  useEffect(() => {
    if (outcome === null) return;
    // Settling unmounts the driver, maybe before it has dropped the handoff:
    // one left behind would be sent again by the chat's tile.
    dropHandoff(scope, messageId);
    settleTaskStartFirstMessage(requestId, outcome);
  }, [messageId, outcome, requestId, scope]);
  return null;
}

/**
 * `null` while the host has yet to say. `rejected`: it refused the re-send,
 * which counts only when it is not seen to hold the message.
 */
function firstMessageOutcome(
  state: ChatSessionState,
  messageId: string,
  rejected: boolean,
): "confirmed" | "withdrawn" | null {
  const delivery = state.messageDelivery;
  if (delivery !== null && delivery.messageId === messageId) {
    if (delivery.state.phase === "started") return "confirmed";
    return delivery.state.phase === "withdrawn" ? "withdrawn" : null;
  }
  // No delivery left to watch: a message in the transcript went through.
  const inTranscript = state.messages.some(
    (message) => message.role === "user" && message.messageId === messageId,
  );
  if (inTranscript) return "confirmed";
  return rejected ? "withdrawn" : null;
}
