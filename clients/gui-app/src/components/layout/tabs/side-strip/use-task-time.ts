import { useTaskActivityTimesStore } from "@/stores/layout/task-activity-times-store";
import { useTaskReviewsStore } from "@/stores/layout/task-reviews-store";
import { lastActiveAt } from "./strip-project-states";
import type { StripTaskRow } from "./strip-sections";

/**
 * The time a task's row shows in the By project view: since when it has waited
 * or run, or when it finished. `null` when that is not known, as for a run that
 * was already on when the app opened.
 */
export function useTaskTime(
  epicId: string | null,
  row: StripTaskRow | null,
): number | null {
  const reviews = useTaskReviewsStore((state) => state.reviews);
  const known = useTaskActivityTimesStore((state) => {
    if (epicId === null || row === null) return null;
    return row.section === "working"
      ? (state.startedAt[epicId] ?? null)
      : lastActiveAt(row, epicId, { reviews, times: state.times });
  });
  return known;
}
