import { describe, expect, it } from "vitest";
import type { TaskReviews } from "@/stores/layout/task-reviews-store";
import {
  groupEntriesBySection,
  type StripSectionGroup,
  type StripTaskRow,
} from "../strip-sections";
import { reviewMarksOf, settledReviews } from "../strip-task-reviews";
import { epicTab } from "./strip-sections-fixture";

const AGENTS = { turn: 0, background: 0, coverage: "covered" } as const;
const IDLE: StripTaskRow = { section: "idle", agents: AGENTS };
const WORKING: StripTaskRow = { section: "working", agents: AGENTS };
const ASKING: StripTaskRow = {
  section: "needs-you",
  reason: "approval",
  agentTitle: null,
  agentTitleKind: "chat",
  count: 1,
  createdAt: 1,
};
const done = (at: number | null): StripTaskRow => ({
  section: "to-review",
  outcome: "done",
  at,
});
const failed = (at: number | null): StripTaskRow => ({
  section: "to-review",
  outcome: "failed",
  at,
});

/** One open task per entry, in the state its row says. */
function sections(
  rows: Readonly<Record<string, StripTaskRow>>,
): ReadonlyArray<StripSectionGroup> {
  return groupEntriesBySection(
    Object.entries(rows).map(([epicId, row], stripIndex) => ({
      kind: "tabs",
      itemId: epicId,
      stripIndex,
      section: row.section,
      members: [{ tab: epicTab(epicId), row }],
    })),
  );
}

describe("settledReviews", () => {
  it("records an unread finish or failure", () => {
    expect(
      settledReviews({}, sections({ a: done(5), b: failed(6) }), null),
    ).toEqual({
      a: { outcome: "done", at: 5, reviewed: false },
      b: { outcome: "failed", at: 6, reviewed: false },
    });
  });

  it("keeps a reviewed finish reviewed until a later one", () => {
    const reviews: TaskReviews = {
      a: { outcome: "done", at: 5, reviewed: true },
    };

    expect(settledReviews(reviews, sections({ a: done(5) }), null)).toBe(
      reviews,
    );
    expect(settledReviews(reviews, sections({ a: done(9) }), null)).toEqual({
      a: { outcome: "done", at: 9, reviewed: false },
    });
  });

  it.each([
    { name: "runs again", row: WORKING },
    { name: "asks the person something", row: ASKING },
  ])("forgets the finish of a task that $name", ({ row }) => {
    expect(
      settledReviews(
        { a: { outcome: "done", at: 5, reviewed: false } },
        sections({ a: row }),
        null,
      ),
    ).toEqual({});
  });

  it("returns the record itself while nothing changes", () => {
    const reviews: TaskReviews = {
      a: { outcome: "done", at: 5, reviewed: false },
    };

    expect(settledReviews(reviews, sections({ a: IDLE }), null)).toBe(reviews);
  });

  it("records a failure the person watched, but not a finish they watched", () => {
    expect(settledReviews({}, sections({ a: done(5) }), "a")).toEqual({});
    expect(settledReviews({}, sections({ a: failed(5) }), "a")).toEqual({
      a: { outcome: "failed", at: 5, reviewed: false },
    });
  });

  it("drops the oldest recorded past 200", () => {
    const reviews: TaskReviews = Object.fromEntries(
      Array.from({ length: 200 }, (_, index) => [
        `old-${index}`,
        { outcome: "done" as const, at: index, reviewed: false },
      ]),
    );

    const kept = Object.keys(
      settledReviews(reviews, sections({ fresh: done(999) }), null),
    );

    expect(kept).toHaveLength(200);
    expect(kept[0]).toBe("old-1");
    expect(kept.at(-1)).toBe("fresh");
  });
});

describe("reviewMarksOf", () => {
  const unreviewed = { outcome: "done", at: 3, reviewed: false } as const;

  it("marks an unread finish, and one opened since until it is reviewed", () => {
    const marks = reviewMarksOf(
      sections({ unread: failed(7), opened: IDLE, reviewed: IDLE, none: IDLE }),
      { opened: unreviewed, reviewed: { ...unreviewed, reviewed: true } },
      new Set(),
    );

    expect(Object.fromEntries(marks)).toEqual({
      unread: { outcome: "failed", at: 7, unread: true },
      opened: { outcome: "done", at: 3, unread: false },
    });
  });

  it("marks no task with a live agent", () => {
    expect(
      reviewMarksOf(
        sections({ a: done(5), b: IDLE }),
        { b: unreviewed },
        new Set(["a", "b"]),
      ).size,
    ).toBe(0);
  });
});
