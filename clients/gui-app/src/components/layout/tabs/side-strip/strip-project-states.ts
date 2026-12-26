import type { StripItemTabs } from "./strip-item-tabs";
import { holdsMainChat, type StripProjectGroup } from "./strip-project-groups";
import {
  sectionRank,
  type StripSection,
  type StripSectionGroup,
  type StripTabEntry,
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

function sectionOf(
  item: StripItemTabs,
  entries: StripEntriesByItem,
): StripSection {
  return entries.get(item.itemId)?.section ?? "idle";
}

/** An item's place in its group, the main chat's ahead of every state. */
function rankIn(
  group: StripProjectGroup,
  item: StripItemTabs,
  entries: StripEntriesByItem,
): number {
  if (group.kind === "project" && holdsMainChat(item, group.project)) return -1;
  return sectionRank(sectionOf(item, entries));
}

/**
 * The groups with each one's tasks in the order they need the person: waiting,
 * then finished, then working, then idle, each in the strip's order. A
 * project's main chat stays ahead of them, whatever it is doing. The tabs that
 * are not tasks keep theirs.
 */
export function byUrgency(
  groups: ReadonlyArray<StripProjectGroup>,
  entries: StripEntriesByItem,
): ReadonlyArray<StripProjectGroup> {
  return groups.map((group) =>
    group.kind === "other"
      ? group
      : {
          ...group,
          items: group.items.toSorted(
            (a, b) => rankIn(group, a, entries) - rankIn(group, b, entries),
          ),
        },
  );
}

/** A group's rows, and the idle tasks its "N idle" line stands for. */
export interface IdleFold {
  readonly shown: ReadonlyArray<StripItemTabs>;
  readonly idle: ReadonlyArray<StripItemTabs>;
}

/**
 * What a group's idle fold holds: its idle tasks, a New Task draft never among
 * them. While it is closed the active one is out of it, so the person still
 * sees where they are.
 */
export function idleFoldOf(
  items: ReadonlyArray<StripItemTabs>,
  entries: StripEntriesByItem,
  closed: { readonly activeItemId: string | null } | null,
): IdleFold {
  const folds = (item: StripItemTabs): boolean =>
    sectionOf(item, entries) === "idle" &&
    item.tabs.every((tab) => tab.kind === "epic") &&
    (closed === null || item.itemId !== closed.activeItemId);
  return {
    shown: items.filter((item) => !folds(item)),
    idle: items.filter(folds),
  };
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
