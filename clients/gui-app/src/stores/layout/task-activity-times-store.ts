import { create } from "zustand";

/** A time for each task, by epic id. A task not known yet has no entry. */
export type TaskActivityTimes = Readonly<Record<string, number | undefined>>;

/**
 * When tasks were active, for the By project view. Kept for the app session:
 * the first read after a start fills it again.
 */
export const useTaskActivityTimesStore = create<{
  /** When each was last active, which the view orders them by. */
  readonly times: TaskActivityTimes;
  /** When each running one was seen to start; none for a run already on. */
  readonly startedAt: TaskActivityTimes;
}>(() => ({ times: {}, startedAt: {} }));

/** Keeps the later of each task's known time and its new one. */
export function noteTaskActivity(
  observed: ReadonlyArray<readonly [epicId: string, at: number]>,
): void {
  useTaskActivityTimesStore.setState((state) => {
    const later = observed.filter(
      ([epicId, at]) => at > (state.times[epicId] ?? -Infinity),
    );
    return later.length === 0
      ? state
      : { times: { ...state.times, ...Object.fromEntries(later) } };
  });
}

/** Records when each task's run started, `null` for one that is not running. */
export function noteTaskRuns(
  observed: ReadonlyArray<readonly [epicId: string, at: number | null]>,
): void {
  useTaskActivityTimesStore.setState((state) => {
    const changed = observed.filter(
      ([epicId, at]) => at !== (state.startedAt[epicId] ?? null),
    );
    return changed.length === 0
      ? state
      : {
          startedAt: {
            ...state.startedAt,
            ...Object.fromEntries(
              changed.map(([epicId, at]) => [epicId, at ?? undefined]),
            ),
          },
        };
  });
}
