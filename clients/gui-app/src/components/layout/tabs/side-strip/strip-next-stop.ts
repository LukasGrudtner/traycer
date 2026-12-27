import { projectStateOf } from "./strip-project-states";
import type {
  StripSectionEntry,
  StripSectionGroup,
  StripTaskRow,
} from "./strip-sections";

/** Where the Next button goes, and how many tasks it walks. */
export interface StripNextStop {
  readonly kind: "needs-input" | "completed";
  readonly count: number;
  readonly entry: StripSectionEntry;
}

/** Since when a row has waited; one with no time loaded comes last. */
export function waitingSince(row: StripTaskRow): number {
  switch (row.section) {
    case "needs-you":
      return row.createdAt ?? Infinity;
    case "to-review":
      return row.at ?? Infinity;
    case "working":
    case "idle":
      return Infinity;
  }
}

/** What Next walks a task for; `null` for one with nothing to see. */
export function stopKindOf(row: StripTaskRow): StripNextStop["kind"] | null {
  if (row.section === "to-review" && row.outcome === "done") return "completed";
  return projectStateOf(row) === "needs-input" ? "needs-input" : null;
}

/** The entry's rows of that kind, `[]` when it is not one of its stops. */
function rowsOf(
  entry: StripSectionEntry,
  kind: StripNextStop["kind"],
): ReadonlyArray<StripTaskRow> {
  const rows =
    entry.kind === "prompt" ? [entry.row] : entry.members.map(({ row }) => row);
  return rows.filter((row) => stopKindOf(row) === kind);
}

/**
 * The task that has waited on the person longest, or the one after it when the
 * active task is itself in the queue. With none waiting, the completed tasks not
 * opened yet are walked the same way; `null` when there are none of those
 * either.
 */
export function nextStopOf(
  sections: ReadonlyArray<StripSectionGroup>,
  activeItemId: string | null,
): StripNextStop | null {
  const entries = sections.flatMap((group) => group.entries);
  for (const kind of ["needs-input", "completed"] as const) {
    const queue = entries
      .flatMap((entry) => {
        const rows = rowsOf(entry, kind);
        return rows.length === 0
          ? []
          : [{ entry, since: Math.min(...rows.map(waitingSince)) }];
      })
      // Two unknown times would subtract to NaN.
      .toSorted((a, b) => (a.since === b.since ? 0 : a.since - b.since));
    if (queue.length === 0) continue;
    const current = queue.findIndex(
      ({ entry }) => entry.kind === "tabs" && entry.itemId === activeItemId,
    );
    return {
      kind,
      count: queue.length,
      entry: queue[(current + 1) % queue.length].entry,
    };
  }
  return null;
}
