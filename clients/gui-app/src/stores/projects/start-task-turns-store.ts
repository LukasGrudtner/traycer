import { create } from "zustand";
import type {
  StartTaskOutcome,
  StartTaskTurns,
} from "@/lib/projects/start-task-turn-watch";

/** What this window has seen of one main chat. */
export interface MainChatTurns {
  readonly turns: StartTaskTurns;
  /** By `startTaskOutcomeKey`. */
  readonly outcomes: ReadonlyMap<string, StartTaskOutcome>;
}

export const NO_MAIN_CHAT_TURNS: MainChatTurns = {
  turns: new Map(),
  outcomes: new Map(),
};

/**
 * Kept in memory only: after a restart this window has seen nothing, and every
 * block with no record waits for the person. It outlives the session, which is
 * replaced when its task is parked.
 */
export const useStartTaskTurnsStore = create<{
  readonly byChatId: ReadonlyMap<string, MainChatTurns>;
}>()(() => ({ byChatId: new Map() }));

export function mainChatTurns(chatId: string): MainChatTurns {
  return (
    useStartTaskTurnsStore.getState().byChatId.get(chatId) ?? NO_MAIN_CHAT_TURNS
  );
}

export function updateMainChatTurns(
  chatId: string,
  update: (current: MainChatTurns) => MainChatTurns,
): void {
  const current = mainChatTurns(chatId);
  const next = update(current);
  if (next === current) return;
  useStartTaskTurnsStore.setState((state) => ({
    byChatId: new Map(state.byChatId).set(chatId, next),
  }));
}
