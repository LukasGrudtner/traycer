import type { TaskActivityTimes } from "@/stores/layout/task-activity-times-store";
import type { TaskReviews } from "@/stores/layout/task-reviews-store";
import type { StripItemTabs } from "./strip-item-tabs";
import { holdsMainChat, type StripProjectGroup } from "./strip-project-groups";
import type {
  StripSectionGroup,
  StripTabEntry,
  StripTabMember,
  StripTaskRow,
} from "./strip-sections";

/** What a task in the By project view is waiting for, if anything. */
export type ProjectState = "needs-input" | "completed" | "running";

/** The states in the order a project lists its tasks. */
export const PROJECT_STATES: ReadonlyArray<ProjectState> = [
  "needs-input",
  "completed",
  "running",
];

/**
 * The state a task's row is in: a failed one cannot go on without the person,
 * and one with nothing running and nothing asked is completed, seen or not.
 */
export function projectStateOf(row: StripTaskRow): ProjectState {
  switch (row.section) {
    case "needs-you":
      return "needs-input";
    case "to-review":
      return row.outcome === "failed" ? "needs-input" : "completed";
    case "working":
      return "running";
    case "idle":
      return "completed";
  }
}

/** What stands before a task's name in the By project view. */
export type TaskMark =
  | "needs-input"
  | "failed"
  | "completed"
  /** Completed, and opened since. */
  | "seen"
  | "running";

export function taskMarkOf(row: StripTaskRow): TaskMark {
  switch (row.section) {
    case "needs-you":
      return "needs-input";
    case "to-review":
      return row.outcome === "failed" ? "failed" : "completed";
    case "working":
      return "running";
    case "idle":
      return "seen";
  }
}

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

export type StripStatesByItem = ReadonlyMap<string, ProjectState>;

/** The state a split is placed by: it is completed once both halves are. */
const SPLIT_STATES: ReadonlyArray<ProjectState> = [
  "needs-input",
  "running",
  "completed",
];

/** Each item's state, by item id. A New Task draft has none. */
export function statesByItemOf(entries: StripEntriesByItem): StripStatesByItem {
  return new Map(
    [...entries].flatMap(([id, { members }]) => {
      const states = members
        .filter(({ tab, row }) => tab.kind === "epic" || row.section !== "idle")
        .map(({ row }) => projectStateOf(row));
      const state = SPLIT_STATES.find((one) => states.includes(one));
      return state === undefined ? [] : [[id, state] as const];
    }),
  );
}

/** What the By project view knows of when tasks were last active. */
export interface TaskTimes {
  /** Each task's last finish. */
  readonly reviews: TaskReviews;
  /** Each task's last activity of any kind. */
  readonly times: TaskActivityTimes;
}

/**
 * When a task last asked, finished or was active, `null` when nothing is known
 * of it.
 */
export function lastActiveAt(
  row: StripTaskRow,
  epicId: string | null,
  { reviews, times }: TaskTimes,
): number | null {
  const known = epicId === null ? null : (times[epicId] ?? null);
  switch (row.section) {
    case "needs-you":
      return row.createdAt ?? known;
    case "to-review":
      return row.at ?? known;
    case "working":
      return known;
    case "idle":
      return (epicId === null ? null : reviews[epicId]?.at) ?? known;
  }
}

/**
 * When each item's tasks were last active, by item id, the later half's for a
 * split. A task nothing is known of is taken as the newest, since a new one is
 * what the account has not heard of.
 */
export function recencyByItemOf(
  entries: StripEntriesByItem,
  known: TaskTimes,
): ReadonlyMap<string, number> {
  const recencyOf = ({ tab, row }: StripTabMember): number =>
    lastActiveAt(row, tab.kind === "epic" ? tab.epicId : null, known) ??
    Infinity;
  return new Map(
    [...entries].map(([id, entry]) => [
      id,
      Math.max(...entry.members.map(recencyOf)),
    ]),
  );
}

function stateOrderOf(
  group: StripProjectGroup,
  states: StripStatesByItem,
  newerFirst: (a: StripItemTabs, b: StripItemTabs) => number,
): ReadonlyArray<StripItemTabs> {
  const leads = (item: StripItemTabs): boolean =>
    group.kind === "project" && holdsMainChat(item, group.project);
  const others = group.items.filter((item) => !leads(item));
  return [
    ...group.items.filter(leads),
    ...others.filter((item) => !states.has(item.itemId)),
    ...PROJECT_STATES.flatMap((state) =>
      others
        .filter((item) => states.get(item.itemId) === state)
        .toSorted(newerFirst),
    ),
  ];
}

/**
 * The groups with each one's tasks by state, the most recent first in each,
 * after its New Task drafts. A project's main chat stays ahead of them all,
 * whatever it is doing. The tabs that are not tasks keep the strip's order.
 */
export function byStateAndRecency(
  groups: ReadonlyArray<StripProjectGroup>,
  states: StripStatesByItem,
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
          items: stateOrderOf(group, states, newerFirst),
        },
  );
}

/** How many of a folded group's tasks have something to tell. */
export interface StripStateTally {
  readonly needsInput: number;
  readonly failed: number;
  /** Finished and not opened since. */
  readonly completed: number;
  readonly running: number;
}

/** A split counts each half. */
export function stateTallyOf(
  items: ReadonlyArray<StripItemTabs>,
  entries: StripEntriesByItem,
): StripStateTally {
  const rows = items.flatMap((item) =>
    (entries.get(item.itemId)?.members ?? []).map(({ row }) => row),
  );
  const count = (matches: (row: StripTaskRow) => boolean): number =>
    rows.filter(matches).length;
  return {
    needsInput: count((row) => row.section === "needs-you"),
    failed: count(
      (row) => row.section === "to-review" && row.outcome === "failed",
    ),
    completed: count(
      (row) => row.section === "to-review" && row.outcome === "done",
    ),
    running: count((row) => row.section === "working"),
  };
}
