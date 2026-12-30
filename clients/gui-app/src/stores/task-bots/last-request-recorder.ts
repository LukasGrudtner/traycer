import type { OpenMessage } from "@traycer/protocol/host/agent/gui/open-harness-wire";
import { queueSteerRowId } from "@traycer/protocol/persistence/chat-transcript/row-projection";
import { withoutAddedBlocks } from "@/lib/composer/added-blocks";
import { composerDisplayPlainText } from "@/lib/composer/composer-display-plain-text";
import { isPersonReactionRecord } from "@/lib/chat/person-reaction-rows";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  isWindowedTranscript,
  type ChatSessionState,
  type ChatSessionStoreHandle,
} from "@/stores/chats/chat-session-store";
import {
  requestExcerpt,
  useLastRequestStore,
} from "@/stores/task-bots/last-request-store";

/** The parts of a chat's session a request is read from. */
export type RequestTranscript = Pick<
  ChatSessionState,
  "messages" | "snapshotLoaded" | "transcriptDerived" | "transcriptWindow"
>;

type UserMessage = Extract<OpenMessage, { readonly role: "user" }>;

/** The part every steer row's id starts with; the rest names no message. */
const STEER_ROW_PREFIX = queueSteerRowId("");

/**
 * Whether `viewerId` wrote `message` in Traycer. Slack and other outside
 * messages carry the bot owner's `user` sender, so the kind decides too.
 */
function isRequestOf(
  message: OpenMessage,
  viewerId: string,
): message is UserMessage {
  return (
    message.role === "user" &&
    message.message.kind === "user" &&
    message.sender.type === "user" &&
    message.sender.userId === viewerId &&
    !isPersonReactionRecord(message)
  );
}

/**
 * The newest loaded message `viewerId` wrote. A message whose body is not
 * loaded is passed over: its index entry says neither who sent it nor whether
 * it came from Slack.
 */
export function newestRequest(
  messages: ReadonlyArray<OpenMessage>,
  viewerId: string,
): UserMessage | null {
  let newest: UserMessage | null = null;
  // Transcript order is time order but for a body kept from before a rebuild,
  // so the walk stops at the first match with no later one before it.
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!isRequestOf(message, viewerId)) continue;
    if (newest === null || message.timestamp > newest.timestamp) {
      newest = message;
      continue;
    }
    break;
  }
  return newest;
}

/**
 * Whether the chat no longer holds the message: undone, or replaced by an
 * edit. `false` while the transcript cannot say, so a request is only ever
 * withdrawn on the whole chat's word.
 */
export function requestWithdrawn(
  transcript: RequestTranscript,
  request: { readonly messageId: string; readonly at: number },
): boolean {
  if (!transcript.snapshotLoaded) return false;
  if (
    transcript.messages.some(
      (message) => message.messageId === request.messageId,
    )
  ) {
    return false;
  }
  if (!isWindowedTranscript(transcript)) return true;
  const window = transcript.transcriptWindow;
  if (!window.skeletonComplete || window.invalidated) return false;
  for (let ordinal = window.skeleton.length - 1; ordinal >= 0; ordinal -= 1) {
    const entry = window.skeleton[ordinal];
    if (entry === undefined) return false;
    if (entry.role !== "user" || entry.sentByAgent === true) continue;
    if (entry.rowId === request.messageId) return false;
    // A message sent into a running turn is listed under its queue item, so
    // this row may be the request.
    if (entry.rowId.startsWith(STEER_ROW_PREFIX)) return false;
    if (entry.createdAt < request.at) return true;
  }
  return true;
}

/**
 * Keeps the person's last request in the task up to date from one chat's
 * session, for as long as the session lives. The newest request across the
 * task's chats wins; only the chat that holds it can take it back.
 */
export function recordLastRequests(
  handle: Pick<ChatSessionStoreHandle, "epicId" | "chatId" | "store">,
  hostId: string,
): void {
  const { epicId, chatId, store } = handle;
  // The transcript is republished for each streamed token, so the projection
  // of a long message to text runs once per message.
  let projected: {
    readonly message: OpenMessage;
    readonly text: string;
  } | null = null;
  const textOf = (message: UserMessage): string => {
    if (projected?.message !== message) {
      projected = {
        message,
        // The person's part: not what Traycer added to the message.
        text: requestExcerpt(
          composerDisplayPlainText(withoutAddedBlocks(message.message.content)),
        ),
      };
    }
    return projected.text;
  };

  const record = (transcript: RequestTranscript): void => {
    const viewerId = useAuthStore.getState().profile?.userId ?? null;
    if (viewerId === null || !transcript.snapshotLoaded) return;
    const requests = useLastRequestStore.getState();
    const known = Object.hasOwn(requests.byTaskId, epicId)
      ? requests.byTaskId[epicId].request
      : null;
    const newest = newestRequest(transcript.messages, viewerId);
    const replaces =
      known === null ||
      (newest !== null &&
        (newest.timestamp > known.at ||
          (known.chatId === chatId && newest.messageId === known.messageId))) ||
      (known.chatId === chatId && requestWithdrawn(transcript, known));
    if (!replaces) return;
    requests.setRequest(
      epicId,
      newest === null
        ? null
        : {
            chatId,
            hostId,
            messageId: newest.messageId,
            at: newest.timestamp,
            text: textOf(newest),
          },
      Date.now(),
    );
  };

  record(store.getState());
  store.subscribe((state, previous) => {
    if (
      state.messages === previous.messages &&
      state.transcriptWindow.skeleton === previous.transcriptWindow.skeleton &&
      state.transcriptWindow.skeletonComplete ===
        previous.transcriptWindow.skeletonComplete &&
      state.snapshotLoaded === previous.snapshotLoaded
    ) {
      return;
    }
    record(state);
  });
}
