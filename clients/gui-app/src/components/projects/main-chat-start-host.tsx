import { useEffect, useState, type ReactNode } from "react";
import {
  useStartProjectTaskMutation,
  type ProjectTaskAsk,
} from "@/hooks/projects/use-start-project-task-mutation";
import { useEpicParked } from "@/lib/epics/epic-parking";
import { takeAutomaticStartSlot } from "@/lib/projects/automatic-start-limit";
import type { ProjectMainChat } from "@/lib/projects/project-model";
import {
  projectTaskStartId,
  type ProjectTaskRequest,
} from "@/lib/projects/start-project-task";
import {
  mainChatRunSettings,
  projectTaskDetails,
  startTaskReplyOfTurn,
} from "@/lib/projects/start-task-reply";
import {
  observeStartTaskTurns,
  releaseStartTaskTurns,
  startTaskHold,
  startTaskOutcomeKey,
  type StartTaskOutcome,
} from "@/lib/projects/start-task-turn-watch";
import { useChatSessionHandleForContainer } from "@/lib/registries/chat-session-registry";
import { useAuthStore } from "@/stores/auth/auth-store";
import type { ChatSessionState } from "@/stores/chats/chat-session-store";
import {
  readTaskStart,
  type ProjectTaskStart,
} from "@/stores/projects/project-task-starts-store";
import {
  selectActiveProjects,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import {
  mainChatTurns,
  updateMainChatTurns,
  type MainChatTurns,
} from "@/stores/projects/start-task-turns-store";

/**
 * Keeps the main chat of every active project connected, tab or no tab, watches
 * its turns and starts the tasks a turn may start by itself: the only place
 * that asks for an automatic start. Hosted by the shell.
 */
export function MainChatStartHost(): ReactNode {
  const projects = useProjectsStore(selectActiveProjects);
  return projects.map((project) =>
    project.mainChat === null ? null : (
      <MainChatLease
        key={project.mainChat.chatId}
        projectId={project.id}
        mainChat={project.mainChat}
      />
    ),
  );
}

interface MainChatProps {
  readonly projectId: string;
  readonly mainChat: ProjectMainChat;
}

/**
 * Parking a task whose tab has been hidden disposes its sessions, and leaves a
 * holder with a dead one: take the lease again when it parks. Opening it again
 * disposes nothing, so the watch stays on through a turn under way.
 */
function MainChatLease(props: MainChatProps): ReactNode {
  const parked = useEpicParked(props.mainChat.taskId);
  const [lease, setLease] = useState({ parked, taken: 0 });
  if (lease.parked !== parked) {
    setLease({ parked, taken: lease.taken + (parked ? 1 : 0) });
  }
  return <MainChatWatch key={lease.taken} {...props} />;
}

function MainChatWatch(props: MainChatProps): null {
  const { projectId, mainChat } = props;
  const { taskId, chatId, hostId } = mainChat;
  const handle = useChatSessionHandleForContainer(taskId, chatId, hostId, true);
  const { mutateAsync } = useStartProjectTaskMutation({ projectId, mainChat });

  useEffect(() => {
    if (handle === null) return;
    const observe = (chat: ChatSessionState): void => {
      const seen = mainChatTurns(chatId);
      const { next, ready } = observeMainChat(seen, chat, projectId);
      if (next === seen) return;
      updateMainChatTurns(chatId, () => next);
      for (const request of ready) {
        void startByItself({ ...request, chatId, start: mutateAsync });
      }
    };
    observe(handle.store.getState());
    const unsubscribe = handle.store.subscribe(observe);
    return () => {
      unsubscribe();
      updateMainChatTurns(chatId, (seen) => ({
        ...seen,
        turns: releaseStartTaskTurns(seen.turns),
      }));
    };
  }, [handle, chatId, projectId, mutateAsync]);

  return null;
}

/** A request every rule lets start by itself, the hour's limit aside. */
interface ReadyRequest {
  readonly outcomeKey: string;
  readonly details: Omit<ProjectTaskRequest, "projectId" | "mainChat">;
}

/** The watched turns after `chat`, judging each that just settled. */
function observeMainChat(
  seen: MainChatTurns,
  chat: ChatSessionState,
  projectId: string,
): {
  readonly next: MainChatTurns;
  readonly ready: ReadonlyArray<ReadyRequest>;
} {
  const turns = observeStartTaskTurns(seen.turns, chat);
  if (turns === seen.turns) return { next: seen, ready: [] };
  const project = useProjectsStore
    .getState()
    .projects.find((candidate) => candidate.id === projectId);
  const settings = mainChatRunSettings(chat);
  const outcomes = new Map(seen.outcomes);
  const ready: ReadyRequest[] = [];
  for (const [turnId, turn] of turns) {
    if (turn.end !== "settled" || seen.turns.get(turnId)?.end === "settled") {
      continue;
    }
    const reply = startTaskReplyOfTurn(chat.messages, turnId);
    if (reply === null || reply.requests.length === 0) continue;
    const hold = startTaskHold({
      switchOn: project?.startTasksAutomatically === true,
      signedInUserId: useAuthStore.getState().profile?.userId ?? null,
      userMessageId: turn.userMessageId,
      reply,
      messages: chat.messages,
    });
    for (const request of reply.requests) {
      const outcomeKey = startTaskOutcomeKey(turnId, request.blockIndex);
      if (hold !== null) {
        outcomes.set(outcomeKey, { kind: "hold", reason: hold });
      } else if (settings === null) {
        outcomes.set(outcomeKey, {
          kind: "failed",
          reason: "The main chat's model settings are not loaded.",
        });
      } else {
        const details = projectTaskDetails({ reply, request, settings });
        ready.push({ outcomeKey, details });
      }
    }
  }
  return { next: { turns, outcomes }, ready };
}

/**
 * Takes the request's place in the hour's limit, then asks for its task. One
 * with a record was already asked for, by this window or another.
 */
async function startByItself(
  input: ReadyRequest & {
    readonly chatId: string;
    readonly start: (ask: ProjectTaskAsk) => Promise<ProjectTaskStart | null>;
  },
): Promise<void> {
  const { chatId, details, outcomeKey } = input;
  const requestId = projectTaskStartId({ chatId, ...details });
  if (readTaskStart(requestId) !== null) return;
  const note = (outcome: StartTaskOutcome): void => {
    updateMainChatTurns(chatId, (seen) => ({
      ...seen,
      outcomes: new Map(seen.outcomes).set(outcomeKey, outcome),
    }));
  };
  if (!(await takeAutomaticStartSlot({ chatId, requestId }))) {
    note({ kind: "hold", reason: "hour_limit" });
    return;
  }
  const stands = await input.start({ ...details, asked: "automatic" });
  // With no record, this is all the card can read it from.
  if (stands?.status === "failed" && readTaskStart(requestId) === null) {
    note({ kind: "failed", reason: stands.reason });
  }
}
