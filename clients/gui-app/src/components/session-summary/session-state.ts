import { ownChatStatusKind } from "@/components/epic-canvas/sidebar/use-chat-archive-hidden-ids";
import type {
  AgentActivityCoverage,
  AgentActivityTier,
} from "@/lib/agent-activity";
import type { NeedsYouReason } from "@/stores/notifications/needs-you-items";
import type { NotificationIndicatorState } from "@/stores/notifications/notification-indicator-state";

/** What a task is doing now, as one state. */
export type SessionState =
  | { readonly kind: "needs-you"; readonly reason: NeedsYouReason }
  | { readonly kind: "failed" | "working" | "waiting" | "idle" };

/** What one agent of a task says about itself. */
export interface AgentSignals {
  readonly indicator: NotificationIndicatorState;
  /** `undefined` while it is not working. */
  readonly tier: AgentActivityTier | undefined;
}

/**
 * The most urgent state among a task's agents, in the order the tab strip
 * ranks them: needs you, failed, working, waiting, else idle. `null` for a
 * task with no agents, and for a quiet one with a machine the activity plane
 * does not reach, whose silence is not idleness.
 */
export function sessionStateOf(
  agents: ReadonlyArray<AgentSignals>,
  coverage: AgentActivityCoverage,
): SessionState | null {
  if (agents.length === 0) return null;
  if (agents.some(({ indicator }) => indicator.pendingApproval))
    return { kind: "needs-you", reason: "approval" };
  if (agents.some(({ indicator }) => indicator.pendingInterview))
    return { kind: "needs-you", reason: "reply" };
  const failed = agents.some(
    ({ indicator, tier }) =>
      ownChatStatusKind(indicator, tier, "indeterminate") === "failure",
  );
  if (failed) return { kind: "failed" };
  if (agents.some(({ tier }) => tier === "turn")) return { kind: "working" };
  if (agents.some(({ tier }) => tier === "background"))
    return { kind: "waiting" };
  return coverage === "unserved" ? null : { kind: "idle" };
}
