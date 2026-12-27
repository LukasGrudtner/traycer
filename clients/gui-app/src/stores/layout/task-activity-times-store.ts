import { create } from "zustand";

/** When each task was last active, by epic id. A task not known yet has no entry. */
export type TaskActivityTimes = Readonly<Record<string, number | undefined>>;

/**
 * What the By project view orders its running and idle tasks by. Kept for the
 * app session: the first read after a start fills it again.
 */
export const useTaskActivityTimesStore = create<{
  readonly times: TaskActivityTimes;
}>(() => ({ times: {} }));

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
