import { describe, expect, it } from "vitest";
import type { StripItemTabs } from "../strip-item-tabs";
import {
  byStateAndRecency,
  entriesByItemOf,
  recencyByItemOf,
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

/** The items in the order one project lists them, given in strip order. */
function listed(
  items: ReadonlyArray<Readonly<Record<string, StripTaskRow>>>,
  times: Readonly<Record<string, number>>,
): ReadonlyArray<string> {
  const entries = entriesByItemOf(sectionsOf(items));
  const group = {
    kind: "no-project" as const,
    headed: false,
    items: items.map((rows, stripIndex): StripItemTabs => ({
      itemId: Object.keys(rows).join("+"),
      stripIndex,
      group: null,
      tabs: Object.keys(rows).map(epicTab),
    })),
  };
  return byStateAndRecency(
    [group],
    entries,
    recencyByItemOf(entries, times),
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
          { failedNew: finished("failed", 20) },
          { askedOld: waiting(10) },
          { askedNew: waiting(20) },
        ],
        // A finish and a request go by their own time, not the task's.
        { idleOld: 1, idleNew: 2, runOld: 1, runNew: 2, doneOld: 99 },
      ),
    ).toEqual([
      "askedNew",
      "askedOld",
      "failedNew",
      "doneOld",
      "runNew",
      "runOld",
      "idleNew",
      "idleOld",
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
});
