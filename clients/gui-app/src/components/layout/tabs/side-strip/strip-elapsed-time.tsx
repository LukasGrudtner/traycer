import type { ReactNode } from "react";
import { useSampledNow } from "@/lib/relative-time";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "25m", "13h" or "3d", rounded down; `null` under a minute. */
function elapsedOf(elapsedMs: number): string | null {
  if (elapsedMs < MINUTE_MS) return null;
  if (elapsedMs < HOUR_MS) return `${Math.floor(elapsedMs / MINUTE_MS)}m`;
  if (elapsedMs < DAY_MS) return `${Math.floor(elapsedMs / HOUR_MS)}h`;
  return `${Math.floor(elapsedMs / DAY_MS)}d`;
}

/** The words around the time, for a line that is a sentence. */
export interface StripElapsedWords {
  readonly underAMinute: string;
  readonly of: (elapsed: string) => string;
}

const BARE: StripElapsedWords = {
  underAMinute: "now",
  of: (elapsed) => elapsed,
};

/**
 * The time since `since`, in its own leaf so the shared minute tick repaints
 * this span and not the row that holds it.
 */
export function StripElapsedTime(props: {
  readonly since: number;
  readonly className: string;
  readonly testId: string | undefined;
  readonly words?: StripElapsedWords;
}): ReactNode {
  const now = useSampledNow();
  const words = props.words ?? BARE;
  const elapsed = elapsedOf(now - props.since);
  return (
    <span data-testid={props.testId} className={props.className}>
      {elapsed === null ? words.underAMinute : words.of(elapsed)}
    </span>
  );
}
