/**
 * The automatic starts of each main chat in the last hour, on this computer:
 * they spend the person's provider plan.
 */
import { z } from "zod";

import { persistKey } from "@/lib/persist";
import { inTurn } from "@/lib/projects/project-lock";

export const AUTOMATIC_STARTS_PER_HOUR = 6;

const HOUR_MS = 60 * 60 * 1_000;

const startsSchema = z.array(
  z.object({ requestId: z.string(), at: z.number() }),
);

/**
 * Counts a request against its main chat's hour, once however many windows ask,
 * and answers whether it may start by itself. A start that then makes nothing
 * stays counted.
 */
export function takeAutomaticStartSlot(input: {
  readonly chatId: string;
  readonly requestId: string;
}): Promise<boolean> {
  const key = `${persistKey("project-automatic-starts:")}${input.chatId}`;
  return inTurn(`traycer:project-automatic-starts:${input.chatId}`, () =>
    Promise.resolve(takeSlot(key, input.requestId, Date.now())),
  );
}

type Starts = z.infer<typeof startsSchema>;

function takeSlot(key: string, requestId: string, now: number): boolean {
  const stored = readStarts(key);
  if (stored === null) {
    // A count that cannot be read is a full one, from now so that it expires.
    writeStarts(
      key,
      Array.from({ length: AUTOMATIC_STARTS_PER_HOUR }, () => ({
        requestId: "",
        at: now,
      })),
    );
    return false;
  }
  const recent = stored.filter((start) => now - start.at < HOUR_MS);
  if (recent.some((start) => start.requestId === requestId)) return true;
  if (recent.length >= AUTOMATIC_STARTS_PER_HOUR) return false;
  // Uncounted, it may not start.
  return writeStarts(key, [...recent, { requestId, at: now }]);
}

/** `null` for a count that is there and cannot be read. */
function readStarts(key: string): Starts | null {
  const raw = window.localStorage.getItem(key);
  if (raw === null) return [];
  try {
    return startsSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

/** Answers `false` when storage refused it. */
function writeStarts(key: string, starts: Starts): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(starts));
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return false;
  }
  return true;
}
