import type {
  TaskReview,
  TaskReviews,
} from "@/stores/layout/task-reviews-store";
import {
  moreUrgentSection,
  regroupEntries,
  type StripSectionEntry,
  type StripSectionGroup,
  type StripTabMember,
  type StripTaskRow,
  type ToReviewRow,
} from "./strip-sections";

/** The most finishes kept; the oldest recorded go first. */
const MAX_REVIEWS = 200;

/** Each open task's row, by epic id. */
function taskRowsOf(
  sections: ReadonlyArray<StripSectionGroup>,
): ReadonlyMap<string, StripTaskRow> {
  return new Map(
    sections.flatMap((group) =>
      group.entries.flatMap((entry) =>
        entry.kind === "tabs"
          ? entry.members.flatMap(
              ({ tab, row }): Array<[string, StripTaskRow]> =>
                tab.kind === "epic" ? [[tab.epicId, row]] : [],
            )
          : [],
      ),
    ),
  );
}

/** Whether `row` is a finish later than the one `review` has. */
function finishedAgain(row: ToReviewRow, review: TaskReview): boolean {
  if (row.at === null) return false;
  return review.at === null || row.at > review.at;
}

/**
 * The finish to keep for a task in `row`'s state; `undefined` for none. One the
 * person watched is seen already, but a failure still waits on them.
 */
function reviewAfter(
  row: StripTaskRow,
  review: TaskReview | undefined,
  watched: boolean,
): TaskReview | undefined {
  switch (row.section) {
    case "needs-you":
    case "working":
      return undefined;
    case "idle":
      return review;
    case "to-review":
      if (watched && row.outcome === "done") return review;
      return review === undefined || finishedAgain(row, review)
        ? { outcome: row.outcome, at: row.at, reviewed: false }
        : review;
  }
}

/**
 * The finishes to keep, given what the strip's tasks are doing: an unread
 * finish is recorded, and a task that runs or asks again drops its own.
 * `watchedEpicId` is the task the person is looking at.
 * Returns `reviews` itself when nothing changes.
 */
export function settledReviews(
  reviews: TaskReviews,
  sections: ReadonlyArray<StripSectionGroup>,
  watchedEpicId: string | null,
): TaskReviews {
  const next = new Map(Object.entries(reviews));
  let changed = false;
  for (const [epicId, row] of taskRowsOf(sections)) {
    const review = reviews[epicId];
    const after = reviewAfter(row, review, epicId === watchedEpicId);
    if (after === review) continue;
    changed = true;
    // Out and in again, so the record stays in the order of the finishes.
    next.delete(epicId);
    if (after !== undefined) next.set(epicId, after);
  }
  return changed ? Object.fromEntries([...next].slice(-MAX_REVIEWS)) : reviews;
}

/**
 * A task's row as the By project view reads it: one agent's finish does not
 * complete a task another still works in, and a failure outlasts being opened.
 */
function projectMember(
  member: StripTabMember,
  reviews: TaskReviews,
): StripTabMember {
  const { tab, row } = member;
  if (tab.kind !== "epic") return member;
  if (row.section === "to-review") {
    const { agents } = row;
    return row.outcome === "done" && agents.turn + agents.background > 0
      ? { tab, row: { section: "working", agents } }
      : member;
  }
  const review = reviews[tab.epicId];
  if (
    row.section !== "idle" ||
    review?.outcome !== "failed" ||
    review.reviewed
  ) {
    return member;
  }
  return {
    tab,
    row: {
      section: "to-review",
      outcome: "failed",
      at: review.at,
      agents: row.agents,
    },
  };
}

/**
 * The sections as the By project view reads them (`projectMember`). Returns
 * `sections` itself when that changes nothing.
 */
export function projectSectionsOf(
  sections: ReadonlyArray<StripSectionGroup>,
  reviews: TaskReviews,
): ReadonlyArray<StripSectionGroup> {
  const entries = sections.flatMap((group) => group.entries);
  const kept = entries.map((entry): StripSectionEntry => {
    if (entry.kind !== "tabs") return entry;
    const members = entry.members.map((member) =>
      projectMember(member, reviews),
    );
    if (members.every((member, index) => member === entry.members[index])) {
      return entry;
    }
    return {
      ...entry,
      members,
      section: members
        .map((member) => member.row.section)
        .reduce(moreUrgentSection),
    };
  });
  return kept.every((entry, index) => entry === entries[index])
    ? sections
    : regroupEntries(kept);
}

/** The open tasks with an unseen finish or a failure, by epic id. */
export function finishedTasksOf(
  sections: ReadonlyArray<StripSectionGroup>,
): ReadonlyMap<string, ToReviewRow> {
  return new Map(
    [...taskRowsOf(sections)].flatMap(([epicId, row]) =>
      row.section === "to-review" ? [[epicId, row] as const] : [],
    ),
  );
}
