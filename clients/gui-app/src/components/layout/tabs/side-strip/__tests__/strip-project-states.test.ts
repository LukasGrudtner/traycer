import { describe, expect, it } from "vitest";
import type { StripItemTabs } from "../strip-item-tabs";
import {
  byStateAndRecency,
  entriesByItemOf,
  recencyByItemOf,
  stateTallyOf,
  statesByItemOf,
} from "../strip-project-states";
import type { StripTaskRow } from "../strip-sections";
import {
  epicTab,
  finished,
  IDLE,
  sectionsOf,
  waiting,
  WORKING,
} from "./section-fixtures";

type Items = ReadonlyArray<Readonly<Record<string, StripTaskRow>>>;

function itemTabsOf(items: Items): ReadonlyArray<StripItemTabs> {
  return items.map((rows, stripIndex) => ({
    itemId: Object.keys(rows).join("+"),
    stripIndex,
    group: null,
    tabs: Object.keys(rows).map(epicTab),
  }));
}

/** The items in the order one project lists them, given in strip order. */
function listed(
  items: Items,
  times: Readonly<Record<string, number>>,
): ReadonlyArray<string> {
  const entries = entriesByItemOf(sectionsOf(items));
  const group = {
    kind: "no-project" as const,
    headed: false,
    items: itemTabsOf(items),
  };
  return byStateAndRecency(
    [group],
    statesByItemOf(entries),
    recencyByItemOf(entries, { reviews: {}, times }),
  ).flatMap(({ items: shown }) => shown.map((item) => item.itemId));
}

describe("byStateAndRecency", () => {
  it("lists each state's tasks by when they asked, finished or were last active, the latest first", () => {
    expect(
      listed(
        [
          { idleOld: IDLE },
          { idleNew: IDLE },
          { runOld: WORKING },
          { runNew: WORKING },
          { doneOld: finished("done", 10) },
          { failedNew: finished("failed", 30) },
          { askedOld: waiting(10) },
          { askedNew: waiting(20) },
        ],
        // A finish and a request go by their own time, not the task's.
        { idleOld: 1, idleNew: 2, runOld: 1, runNew: 2, doneOld: 99 },
      ),
    ).toEqual([
      // A failure waits on the person as a request does.
      "failedNew",
      "askedNew",
      "askedOld",
      // Opened or not, a completed task goes by when it finished.
      "doneOld",
      "idleNew",
      "idleOld",
      "runNew",
      "runOld",
    ]);
  });

  it("places a split by its later half, and tasks with no known time first in the strip's order", () => {
    expect(
      listed(
        [
          { single: IDLE },
          { left: IDLE, right: IDLE },
          { unknownA: IDLE },
          { unknownB: IDLE },
        ],
        { single: 5, left: 1, right: 9 },
      ),
    ).toEqual(["unknownA", "unknownB", "left+right", "single"]);
  });

  it("places a split by the half that needs input, then by the one still running", () => {
    expect(
      listed(
        [
          { done: finished("done", 5) },
          { a: finished("done", 5), b: WORKING },
          { c: WORKING, d: waiting(5) },
        ],
        {},
      ),
    ).toEqual(["c+d", "done", "a+b"]);
  });
});

describe("recencyByItemOf", () => {
  it("takes a task opened since it finished by its finish, not by its last activity", () => {
    const entries = entriesByItemOf(sectionsOf([{ a: IDLE }, { b: IDLE }]));

    const recency = recencyByItemOf(entries, {
      reviews: { a: { outcome: "done", at: 10, reviewed: false } },
      times: { a: 99, b: 20 },
    });

    expect([...recency]).toEqual([
      ["a", 10],
      ["b", 20],
    ]);
  });
});

describe("stateTallyOf", () => {
  it("counts each half, a failure apart, and leaves out what was opened", () => {
    const items: Items = [
      { a: waiting(1), b: WORKING },
      { c: finished("failed", 1) },
      { d: finished("done", 1) },
      { e: IDLE },
    ];

    expect(
      stateTallyOf(itemTabsOf(items), entriesByItemOf(sectionsOf(items))),
    ).toEqual({ needsInput: 1, failed: 1, completed: 1, running: 1 });
  });
});
