import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { persistKey, STORE_KEYS } from "@/lib/persist";
import { useTaskReviewsStore } from "@/stores/layout/task-reviews-store";

const KEY = persistKey(STORE_KEYS.taskReviews);

beforeEach(() => {
  window.localStorage.clear();
  useTaskReviewsStore.setState({ reviews: {} });
});

afterEach(() => {
  window.localStorage.clear();
  useTaskReviewsStore.setState({ reviews: {} });
});

async function rehydrateFrom(reviews: unknown): Promise<void> {
  window.localStorage.setItem(
    KEY,
    JSON.stringify({ state: { reviews }, version: 1 }),
  );
  await useTaskReviewsStore.persist.rehydrate();
}

describe("task reviews record", () => {
  it("is read from the key and shape the 1.5 build saved", async () => {
    expect(KEY).toBe("traycer-gui-app:task-reviews");
    const saved = {
      "epic-a": { outcome: "done", at: 5_000, reviewed: false },
      "epic-b": { outcome: "failed", at: null, reviewed: true },
    };

    await rehydrateFrom(saved);

    expect(useTaskReviewsStore.getState().reviews).toEqual(saved);
  });

  it("drops malformed entries and keeps the rest", async () => {
    const good = { outcome: "done", at: 1, reviewed: false };

    await rehydrateFrom({
      good,
      outcome: { outcome: "running", at: 1, reviewed: false },
      time: { outcome: "done", at: "1", reviewed: false },
      reviewed: { outcome: "done", at: 1 },
      empty: null,
    });

    expect(useTaskReviewsStore.getState().reviews).toEqual({ good });
  });

  it.each([
    { name: "is not a record", reviews: 3 },
    { name: "is missing", reviews: undefined },
  ])("reads as empty when the list $name", async ({ reviews }) => {
    useTaskReviewsStore.setState({
      reviews: { old: { outcome: "done", at: 1, reviewed: false } },
    });

    await rehydrateFrom(reviews);

    expect(useTaskReviewsStore.getState().reviews).toEqual({});
  });
});
