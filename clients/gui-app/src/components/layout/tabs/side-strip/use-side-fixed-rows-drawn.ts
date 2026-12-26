import { useVoiceSessionStore } from "@/stores/voice/voice-session-store";
import type { TracyStripEntry } from "../tab-strip-controller";

/**
 * Whether the strip draws any of its fixed rows: Home, the Tracy entry, or
 * Talk, which has its own gate (voice offered, the session's owner mounted).
 */
export function useSideFixedRowsDrawn(
  homeTabDrawn: boolean,
  tracy: TracyStripEntry | null,
): boolean {
  const talkDrawn = useVoiceSessionStore(
    (state) => state.availability === "live" && state.driver !== null,
  );
  return homeTabDrawn || tracy !== null || talkDrawn;
}
