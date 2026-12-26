/**
 * Which finishes the By project view keeps, and what they do to its sections.
 * The rows drawn from them are `side-tab-strip.test.tsx`'s.
 */
import { describe, expect, it } from "vitest";
import type { TaskReview } from "@/stores/layout/task-reviews-store";
import type { StripTaskRow } from "../strip-sections";
import {
  finishedTasksOf,
  settledReviews,
  withKeptReviews,
} from "../strip-task-reviews";
import {
  finished,
  IDLE,
  sectionsOf,
  waiting,
  WORKING,
} from "./section-fixtures";

const KEPT: TaskReview = { outcome: "done", at: 10, reviewed: false };
const REVIEWED: TaskReview = { ...KEPT, reviewed: true };

describe("settledReviews", () => {
  interface Case {
    readonly name: string;
    readonly review: TaskReview | undefined;
    readonly row: StripTaskRow;
    readonly after: TaskReview | undefined;
  }
  const CASES: ReadonlyArray<Case> = [
    {
      name: "records an unread finish",
      review: undefined,
      row: finished("failed", 10),
      after: { outcome: "failed", at: 10, reviewed: false },
    },
    {
      name: "does not record a reviewed finish again while it is still unread",
      review: REVIEWED,
      row: finished("done", 10),
      after: REVIEWED,
    },
    {
      name: "records a later finish over a reviewed one",
      review: REVIEWED,
      row: finished("failed", 11),
      after: { outcome: "failed", at: 11, reviewed: false },
    },
    { name: "keeps it once read", review: KEPT, row: IDLE, after: KEPT },
    {
      name: "drops it when the task runs",
      review: KEPT,
      row: WORKING,
      after: undefined,
    },
    {
      name: "drops it when the task asks",
      review: REVIEWED,
      row: waiting(12),
      after: undefined,
    },
  ];

  it.each(CASES)("$name", ({ review, row, after }) => {
    const reviews = review === undefined ? {} : { a: review };

    const settled = settledReviews(reviews, sectionsOf([{ a: row }]), null);

    expect(settled.a).toEqual(after);
    // The store is written only on a change.
    expect(settled === reviews).toBe(after === review);
  });

  it("does not record a finish the person watched", () => {
    expect(
      settledReviews(
        {},
        sectionsOf([{ a: finished("done", 1) }, { b: finished("done", 1) }]),
        "a",
      ),
    ).toEqual({ b: { outcome: "done", at: 1, reviewed: false } });
  });

  it("keeps a finish of a task with no open tab", () => {
    expect(
      settledReviews({ closed: KEPT }, sectionsOf([{ a: WORKING }]), null),
    ).toEqual({ closed: KEPT });
  });
});

describe("withKeptReviews", () => {
  it("puts the read task of an unreviewed finish back in To review, and a split by its more urgent half", () => {
    const sections = sectionsOf([
      { a: WORKING, b: IDLE },
      { c: IDLE },
      { d: IDLE },
    ]);

    const kept = withKeptReviews(sections, { b: KEPT, c: KEPT, d: REVIEWED });

    expect(
      kept.map((group) => [
        group.section,
        group.entries.map((entry) => entry.kind === "tabs" && entry.itemId),
      ]),
    ).toEqual([
      ["to-review", ["a+b", "c"]],
      ["idle", ["d"]],
    ]);
    expect([...finishedTasksOf(kept).keys()]).toEqual(["b", "c"]);
  });

  it("returns the sections themselves with nothing to keep", () => {
    const sections = sectionsOf([{ a: WORKING }, { b: IDLE }]);

    expect(withKeptReviews(sections, { a: KEPT, b: REVIEWED })).toBe(sections);
  });
});
