import type { TaskActivityTimes } from "@/stores/layout/task-activity-times-store";
import type { StripItemTabs } from "./strip-item-tabs";
import type { StripProjectGroup } from "./strip-project-groups";
import {
  STRIP_SECTIONS,
  type StripSection,
  type StripSectionGroup,
  type StripTabEntry,
  type StripTabMember,
} from "./strip-sections";

/** The strip's items with the state each one's tasks are in, by item id. */
export type StripEntriesByItem = ReadonlyMap<string, StripTabEntry>;

export function entriesByItemOf(
  sections: ReadonlyArray<StripSectionGroup>,
): StripEntriesByItem {
  return new Map(
    sections.flatMap((group) =>
      group.entries.flatMap((entry) =>
        entry.kind === "tabs" ? [[entry.itemId, entry] as const] : [],
      ),
    ),
  );
}

/**
 * When each item's tasks were last active, by item id, the later half's for a
 * split: when one asked or finished, else `times`. A task nothing is known of
 * is taken as the newest, since a new one is what the account has not heard of.
 */
export function recencyByItemOf(
  entries: StripEntriesByItem,
  times: TaskActivityTimes,
): ReadonlyMap<string, number> {
  const recencyOf = ({ tab, row }: StripTabMember): number => {
    const known = tab.kind === "epic" ? times[tab.epicId] : undefined;
    switch (row.section) {
      case "needs-you":
        return row.createdAt ?? known ?? Infinity;
      case "to-review":
        return row.at ?? known ?? Infinity;
      case "working":
      case "idle":
        return known ?? Infinity;
    }
  };
  return new Map(
    [...entries].map(([id, entry]) => [
      id,
      Math.max(...entry.members.map(recencyOf)),
    ]),
  );
}

/** A group's rows in one state; `null` for a New Task draft, which has none. */
export interface StripStateRun {
  readonly section: StripSection | null;
  readonly items: ReadonlyArray<StripItemTabs>;
}

/**
 * A group's rows as its labels divide them: the drafts, then the tasks that
 * need the person, the finished, the running and the idle. A state none is in
 * is left out.
 */
export function stateRunsOf(
  items: ReadonlyArray<StripItemTabs>,
  entries: StripEntriesByItem,
): ReadonlyArray<StripStateRun> {
  const stateOf = (item: StripItemTabs): StripSection | null => {
    const section = entries.get(item.itemId)?.section ?? "idle";
    return section === "idle" && item.tabs.some((tab) => tab.kind !== "epic")
      ? null
      : section;
  };
  return [null, ...STRIP_SECTIONS].flatMap((section) => {
    const run = items.filter((item) => stateOf(item) === section);
    return run.length === 0 ? [] : [{ section, items: run }];
  });
}

/**
 * The groups with each one's tasks in the order its labels list them, the most
 * recent first under each. The tabs that are not tasks keep the strip's order.
 */
export function byStateAndRecency(
  groups: ReadonlyArray<StripProjectGroup>,
  entries: StripEntriesByItem,
  recency: ReadonlyMap<string, number>,
): ReadonlyArray<StripProjectGroup> {
  const newerFirst = (a: StripItemTabs, b: StripItemTabs): number => {
    const [first, second] = [a, b].map(
      (item) => recency.get(item.itemId) ?? Infinity,
    );
    // Two unknown times would subtract to NaN.
    return first === second ? 0 : second - first;
  };
  return groups.map((group) =>
    group.kind === "other"
      ? group
      : {
          ...group,
          items: stateRunsOf(group.items, entries).flatMap((run) =>
            run.section === null ? run.items : run.items.toSorted(newerFirst),
          ),
        },
  );
}

/** How many of a group's tabs are in each state a header tells of. */
export interface StripStateTally {
  readonly needsYou: number;
  readonly failed: number;
  readonly done: number;
  readonly working: number;
}

/** A split counts each half. */
export function stateTallyOf(
  items: ReadonlyArray<StripItemTabs>,
  entries: StripEntriesByItem,
): StripStateTally {
  const tally = { needsYou: 0, failed: 0, done: 0, working: 0 };
  for (const item of items) {
    for (const { row } of entries.get(item.itemId)?.members ?? []) {
      if (row.section === "needs-you") tally.needsYou += 1;
      else if (row.section === "to-review") tally[row.outcome] += 1;
      else if (row.section === "working") tally.working += 1;
    }
  }
  return tally;
}
