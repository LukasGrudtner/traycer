import {
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { NotificationConsumptionContext } from "@/components/notifications/notification-consumption-context";
import { notificationEntityFromPayload } from "@/lib/notifications";
import { readFocusedHostNotificationPresenceEntity } from "@/lib/notifications/notification-presence";
import { useTaskReviewsStore } from "@/stores/layout/task-reviews-store";
import {
  useMergedNotificationRows,
  useMergedNotificationsActions,
  type MergedNotificationRow,
} from "@/stores/notifications/merged-notifications";
import { StripReviewContext, type StripReview } from "./strip-review-context";
import { StripSectionsContext } from "./strip-sections-context";
import {
  finishedTasksOf,
  settledReviews,
  withKeptReviews,
} from "./strip-task-reviews";
import type { ToReviewRow } from "./strip-sections";
import { useRecordTaskActivity } from "./use-record-task-activity";

/**
 * The By project view's sections: a finished task stays in To review after it
 * is opened, until the person marks it reviewed or it runs again. Records the
 * finishes and when each task was last active, and gives the rows their "Mark
 * reviewed". Mount it under the strip's `StripSectionsScope`, whose own sections
 * the counts outside the list keep.
 */
export function StripReviewScope(props: {
  readonly children: ReactNode;
}): ReactNode {
  const unread = use(StripSectionsContext);
  const reviews = useTaskReviewsStore((state) => state.reviews);
  useRecordTaskActivity(unread);
  const sections = useMemo(
    () => withKeptReviews(unread, reviews),
    [unread, reviews],
  );
  useEffect(() => {
    const stored = useTaskReviewsStore.getState().reviews;
    const settled = settledReviews(
      stored,
      unread,
      readFocusedHostNotificationPresenceEntity()?.epicId ?? null,
    );
    if (settled !== stored) useTaskReviewsStore.setState({ reviews: settled });
  }, [unread]);
  const finished = useMemo(() => finishedTasksOf(sections), [sections]);
  const review = useStripReview(finished);
  return (
    <StripReviewContext value={review}>
      <StripSectionsContext value={sections}>
        {props.children}
      </StripSectionsContext>
    </StripReviewContext>
  );
}

/**
 * Marking a task reviewed also marks the notifications of its finish read, as
 * opening it would.
 */
function useStripReview(
  finished: ReadonlyMap<string, ToReviewRow>,
): StripReview {
  const rows = useMergedNotificationRows();
  const { markAsRead } = useMergedNotificationsActions();
  const consume = use(NotificationConsumptionContext);
  // Read at the click, so a new notification does not redraw every row.
  const latest = useRef({ finished, rows, markAsRead, consume });
  useEffect(() => {
    latest.current = { finished, rows, markAsRead, consume };
  }, [finished, rows, markAsRead, consume]);
  const markReviewed = useCallback((epicId: string): void => {
    const now = latest.current;
    const row = now.finished.get(epicId);
    if (row === undefined) return;
    const unread = unreadOutcomesOf(now.rows, epicId);
    useTaskReviewsStore.setState((state) => ({
      reviews: {
        ...state.reviews,
        [epicId]: {
          outcome: row.outcome,
          at: latestOf([row.at, ...unread.map((entry) => entry.createdAt)]),
          reviewed: true,
        },
      },
    }));
    for (const entry of unread) now.markAsRead(entry);
    // The finish can be known from the task's indicator alone.
    if (unread.length === 0) {
      now.consume?.({ originHostId: null, entity: { epicId } });
    }
  }, []);
  const markAllReviewed = useCallback((): void => {
    for (const epicId of [...latest.current.finished.keys()]) {
      markReviewed(epicId);
    }
  }, [markReviewed]);
  const several = finished.size > 1;
  return useMemo(
    () => ({ markReviewed, markAllReviewed: several ? markAllReviewed : null }),
    [markReviewed, markAllReviewed, several],
  );
}

function latestOf(times: ReadonlyArray<number | null>): number | null {
  const known = times.filter((time) => time !== null);
  return known.length === 0 ? null : Math.max(...known);
}

/** The unread rows that say a task finished or failed. */
function unreadOutcomesOf(
  rows: ReadonlyArray<MergedNotificationRow>,
  epicId: string,
): ReadonlyArray<MergedNotificationRow> {
  return rows.filter(
    (row) =>
      row.readAt === null &&
      (row.severity === "done" || row.severity === "failure") &&
      notificationEntityFromPayload(row.payload)?.epicId === epicId,
  );
}
