import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  basePersistOptions,
  installCrossWindowRehydrate,
  persistKey,
  STORE_KEYS,
} from "@/lib/persist";

/**
 * How one task last finished, and whether the person has marked it reviewed.
 * A reviewed one is kept until the task runs again, so the same finish is not
 * recorded twice while its notifications are still being marked read.
 */
export interface TaskReview {
  readonly outcome: "done" | "failed";
  readonly at: number | null;
  readonly reviewed: boolean;
}

/** The finished tasks by epic id. Most tasks have no entry. */
export type TaskReviews = Readonly<Record<string, TaskReview | undefined>>;

/**
 * The finished tasks the By project view keeps marked after they are opened,
 * which is when their notifications are read. Per device, and shared by its
 * windows.
 */
export const useTaskReviewsStore = create<{ readonly reviews: TaskReviews }>()(
  persist((): { readonly reviews: TaskReviews } => ({ reviews: {} }), {
    ...basePersistOptions(persistKey(STORE_KEYS.taskReviews)),
    storage: createJSONStorage(() => localStorage),
    merge: (persistedState, currentState) => ({
      ...currentState,
      reviews: storedReviews(persistedState),
    }),
  }),
);

/** Another window's review reaches this one live. */
installCrossWindowRehydrate(
  useTaskReviewsStore,
  persistKey(STORE_KEYS.taskReviews),
);

/** The well-formed entries of a stored record; hand-edited storage loses the rest. */
function storedReviews(persistedState: unknown): TaskReviews {
  if (persistedState === null || typeof persistedState !== "object") return {};
  const reviews: unknown = Reflect.get(persistedState, "reviews");
  if (reviews === null || typeof reviews !== "object") return {};
  return Object.fromEntries(
    Object.entries(reviews).filter((entry): entry is [string, TaskReview] =>
      isTaskReview(entry[1]),
    ),
  );
}

function isTaskReview(value: unknown): value is TaskReview {
  if (value === null || typeof value !== "object") return false;
  const outcome: unknown = Reflect.get(value, "outcome");
  const at: unknown = Reflect.get(value, "at");
  return (
    (outcome === "done" || outcome === "failed") &&
    (at === null || typeof at === "number") &&
    typeof Reflect.get(value, "reviewed") === "boolean"
  );
}
