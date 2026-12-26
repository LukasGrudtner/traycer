import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { persistKey, STORE_KEYS } from "@/lib/persist";
import {
  useTaskReviewsStore,
  type TaskReview,
} from "@/stores/layout/task-reviews-store";

const KEY = persistKey(STORE_KEYS.taskReviews);
const DONE: TaskReview = { outcome: "done", at: 5, reviewed: false };
const FAILED: TaskReview = { outcome: "failed", at: null, reviewed: true };

function reset(): void {
  useTaskReviewsStore.setState({ reviews: {} });
  window.localStorage.clear();
}

/** A restart: memory starts empty and reads `record` back. */
async function reload(record: string): Promise<void> {
  reset();
  window.localStorage.setItem(KEY, record);
  await useTaskReviewsStore.persist.rehydrate();
}

beforeEach(reset);
afterEach(reset);

describe("the finished tasks' reviews", () => {
  it("survive a reload", async () => {
    useTaskReviewsStore.setState({ reviews: { a: DONE, b: FAILED } });

    await reload(window.localStorage.getItem(KEY) ?? "");

    expect(useTaskReviewsStore.getState().reviews).toEqual({
      a: DONE,
      b: FAILED,
    });
  });

  it("keep only the well-formed entries of a stored record", async () => {
    await reload(
      JSON.stringify({
        state: {
          reviews: {
            a: DONE,
            outcome: { ...DONE, outcome: "lost" },
            at: { ...DONE, at: "5" },
            reviewed: { ...DONE, reviewed: null },
            nothing: null,
          },
        },
        version: 1,
      }),
    );

    expect(useTaskReviewsStore.getState().reviews).toEqual({ a: DONE });
  });
});
