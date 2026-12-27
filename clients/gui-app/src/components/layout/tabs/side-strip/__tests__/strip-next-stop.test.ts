import { describe, expect, it } from "vitest";
import { nextStopOf } from "../strip-next-stop";
import type { StripSectionGroup } from "../strip-sections";
import {
  finished,
  IDLE,
  sectionsOf,
  waiting,
  WORKING,
} from "./section-fixtures";

/** The stop as "<count> <kind>: <item id>". */
function stop(
  sections: ReadonlyArray<StripSectionGroup>,
  activeItemId: string | null,
): string | null {
  const next = nextStopOf(sections, activeItemId);
  if (next === null) return null;
  const { entry } = next;
  return `${String(next.count)} ${next.kind}: ${entry.kind === "tabs" ? entry.itemId : "prompt"}`;
}

describe("nextStopOf", () => {
  const WAITING = sectionsOf([
    { late: waiting(30) },
    { unknown: waiting(null) },
    { idle: IDLE, early: waiting(10) },
    { done: finished("done", 1) },
  ]);

  it.each([
    { from: null, to: "idle+early" },
    { from: "done", to: "idle+early" },
    { from: "idle+early", to: "late" },
    { from: "late", to: "unknown" },
    { from: "unknown", to: "idle+early" },
  ])("goes from $from to $to, the longest wait first", ({ from, to }) => {
    expect(stop(WAITING, from)).toBe(`3 needs-input: ${to}`);
  });

  it("walks a failed task as one that needs input", () => {
    const sections = sectionsOf([
      { late: waiting(30) },
      { failed: finished("failed", 20) },
      { done: finished("done", 10) },
    ]);

    expect(stop(sections, null)).toBe("2 needs-input: failed");
  });

  it("walks the completed tasks with none waiting, and is null with none of those", () => {
    const sections = sectionsOf([
      { second: finished("done", 20) },
      { first: finished("done", 10) },
      { busy: WORKING },
    ]);

    expect(stop(sections, "busy")).toBe("2 completed: first");
    expect(stop(sectionsOf([{ busy: WORKING }]), "busy")).toBeNull();
  });
});
