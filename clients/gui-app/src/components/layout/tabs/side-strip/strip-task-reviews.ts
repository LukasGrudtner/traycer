import type {
  TaskReview,
  TaskReviews,
} from "@/stores/layout/task-reviews-store";
import type {
  ReviewOutcome,
  StripSectionGroup,
  StripTaskRow,
  ToReviewRow,
} from "./strip-sections";

/** The most finishes kept; the oldest recorded go first. */
const MAX_REVIEWS = 200;

/** What a finished task's row still says. */
export interface TaskReviewMark {
  readonly outcome: ReviewOutcome;
  readonly at: number | null;
  /** Not opened since it finished. */
  readonly unread: boolean;
}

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

/** Whether `row` is of a finish later than the one `review` has. */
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
 * `watchedEpicId` is the task the person is looking at. Returns `reviews`
 * itself when nothing changes.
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
    // Out and in again, so the record stays in the order of finishes.
    next.delete(epicId);
    if (after !== undefined) next.set(epicId, after);
  }
  return changed ? Object.fromEntries([...next].slice(-MAX_REVIEWS)) : reviews;
}

/**
 * The open tasks that finished and are not reviewed, by epic id: an unread
 * finish or failure, or one opened since and kept. A task with a live agent
 * (`workingEpicIds`) has not finished.
 */
export function reviewMarksOf(
  sections: ReadonlyArray<StripSectionGroup>,
  reviews: TaskReviews,
  workingEpicIds: ReadonlySet<string>,
): ReadonlyMap<string, TaskReviewMark> {
  const marks = new Map<string, TaskReviewMark>();
  for (const [epicId, row] of taskRowsOf(sections)) {
    if (workingEpicIds.has(epicId)) continue;
    if (row.section === "to-review") {
      marks.set(epicId, { outcome: row.outcome, at: row.at, unread: true });
      continue;
    }
    const review = reviews[epicId];
    if (row.section === "idle" && review !== undefined && !review.reviewed) {
      marks.set(epicId, {
        outcome: review.outcome,
        at: review.at,
        unread: false,
      });
    }
  }
  return marks;
}
