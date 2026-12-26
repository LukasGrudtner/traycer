import type {
  StripSectionEntry,
  StripSectionGroup,
  StripTaskRow,
} from "./strip-sections";

/** Where the Next button goes, and how many tasks it walks. */
export interface StripNextStop {
  readonly section: "needs-you" | "to-review";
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

function entrySince(entry: StripSectionEntry): number {
  if (entry.kind === "prompt") return waitingSince(entry.row);
  return Math.min(
    ...entry.members.map(({ row }) =>
      row.section === entry.section ? waitingSince(row) : Infinity,
    ),
  );
}

/**
 * The task that has waited on the person longest, or the one after it when the
 * active task is itself in the queue. With none waiting, the finished tasks are
 * walked the same way; `null` when there are none of those either.
 */
export function nextStopOf(
  sections: ReadonlyArray<StripSectionGroup>,
  activeItemId: string | null,
): StripNextStop | null {
  for (const section of ["needs-you", "to-review"] as const) {
    const entries =
      sections.find((group) => group.section === section)?.entries ?? [];
    if (entries.length === 0) continue;
    const queue = entries.toSorted((a, b) => {
      const [since, other] = [entrySince(a), entrySince(b)];
      return since === other ? 0 : since - other;
    });
    const current = queue.findIndex(
      (entry) => entry.kind === "tabs" && entry.itemId === activeItemId,
    );
    return {
      section,
      count: queue.length,
      entry: queue[(current + 1) % queue.length],
    };
  }
  return null;
}
