import type { TaskBotState } from "@/components/task-bots/task-panel/task-bots-model";
import type { NeedsYouReason } from "@/stores/notifications/needs-you-items";

/** What a task is doing now, as one state. */
export type SessionState =
  | { readonly kind: "needs-you"; readonly reason: NeedsYouReason }
  | { readonly kind: "failed" | "working" | "waiting" | "idle" };

/** What one bot or thread says about itself. */
type SessionSignals = Pick<TaskBotState, "activity" | "failed" | "needsYou">;

/**
 * The most urgent state among a task's bots and their threads, in the order
 * the hover card ranks bots: needs you, failed, working, waiting, else idle.
 * `null` for a task with no bots.
 */
export function sessionStateOf(
  bots: ReadonlyArray<{
    readonly state: SessionSignals;
    readonly threads: ReadonlyArray<SessionSignals>;
  }>,
): SessionState | null {
  if (bots.length === 0) return null;
  const states = bots.flatMap((bot) => [bot.state, ...bot.threads]);
  for (const { needsYou } of states) {
    if (needsYou !== null) return { kind: "needs-you", reason: needsYou };
  }
  if (states.some((state) => state.failed)) return { kind: "failed" };
  if (states.some((state) => state.activity === "working"))
    return { kind: "working" };
  if (states.some((state) => state.activity === "waiting"))
    return { kind: "waiting" };
  return { kind: "idle" };
}
