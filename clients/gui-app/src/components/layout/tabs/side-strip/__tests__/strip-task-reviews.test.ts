/**
 * Which finishes the By project view keeps, and what they do to its sections.
 * The rows drawn from them are `side-tab-strip.test.tsx`'s.
 */
import { describe, expect, it } from "vitest";
import type { TaskReview } from "@/stores/layout/task-reviews-store";
import type { StripSectionGroup, StripTaskRow } from "../strip-sections";
import {
  finishedTasksOf,
  projectSectionsOf,
  settledReviews,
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
const FAILED: TaskReview = { outcome: "failed", at: 10, reviewed: false };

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

  it("records a failure the person watched, which still waits on them", () => {
    expect(
      settledReviews({}, sectionsOf([{ a: finished("failed", 10) }]), "a"),
    ).toEqual({ a: FAILED });
  });

  it("keeps a finish of a task with no open tab", () => {
    expect(
      settledReviews({ closed: KEPT }, sectionsOf([{ a: WORKING }]), null),
    ).toEqual({ closed: KEPT });
  });
});

describe("projectSectionsOf", () => {
  function shownOf(sections: ReadonlyArray<StripSectionGroup>) {
    return sections.map((group) => [
      group.section,
      group.entries.map((entry) => entry.kind === "tabs" && entry.itemId),
    ]);
  }

  it("keeps an opened failure until it is reviewed, and an opened done not at all", () => {
    const shown = projectSectionsOf(
      sectionsOf([{ a: WORKING, b: IDLE }, { c: IDLE }, { d: IDLE }]),
      { b: FAILED, c: KEPT, d: { ...FAILED, reviewed: true } },
    );

    expect(shownOf(shown)).toEqual([
      ["to-review", ["a+b"]],
      ["idle", ["c", "d"]],
    ]);
    expect([...finishedTasksOf(shown).keys()]).toEqual(["b"]);
  });

  it.each([
    { outcome: "done", section: "working" },
    { outcome: "failed", section: "to-review" },
  ] as const)(
    "shows a $outcome task whose other work goes on as $section",
    ({ outcome, section }) => {
      const row: StripTaskRow = {
        section: "to-review",
        outcome,
        at: 10,
        agents: { turn: 0, background: 1, coverage: "covered" },
      };

      expect(shownOf(projectSectionsOf(sectionsOf([{ a: row }]), {}))).toEqual([
        [section, ["a"]],
      ]);
    },
  );

  it("returns the sections themselves with nothing to change", () => {
    const sections = sectionsOf([{ a: WORKING }, { b: IDLE }]);

    expect(projectSectionsOf(sections, { a: FAILED, b: KEPT })).toBe(sections);
  });
});
