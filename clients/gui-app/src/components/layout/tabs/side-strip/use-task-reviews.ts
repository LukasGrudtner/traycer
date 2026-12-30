import { use, useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { NotificationConsumptionContext } from "@/components/notifications/notification-consumption-context";
import { notificationEntityFromPayload } from "@/lib/notifications";
import { readFocusedHostNotificationPresenceEntity } from "@/lib/notifications/notification-presence";
import {
  getEpicAgentActivityWithFleetCarry,
  useAgentActivityStore,
} from "@/stores/agent-activity-store";
import { useTaskReviewsStore } from "@/stores/layout/task-reviews-store";
import {
  useMergedNotificationRows,
  useMergedNotificationsActions,
  type MergedNotificationRow,
} from "@/stores/notifications/merged-notifications";
import { StripSectionsContext } from "./strip-sections-context";
import {
  reviewMarksOf,
  settledReviews,
  type TaskReviewMark,
} from "./strip-task-reviews";

/**
 * Group by Project's finished tasks: records each unread finish while
 * `enabled`, and keeps it marked until the person marks it reviewed or the task
 * runs again. `null` while not `enabled`. Read it under the strip's
 * `StripSectionsScope`.
 */
export function useTaskReviewMarks(
  openEpicIds: ReadonlyArray<string>,
  enabled: boolean,
): ReadonlyMap<string, TaskReviewMark> | null {
  const sections = use(StripSectionsContext);
  const reviews = useTaskReviewsStore((state) => state.reviews);
  const workingIds = useAgentActivityStore(
    useShallow(() =>
      enabled
        ? openEpicIds.filter(
            (epicId) =>
              getEpicAgentActivityWithFleetCarry(epicId).working.size > 0,
          )
        : [],
    ),
  );
  useEffect(() => {
    if (!enabled) return;
    const stored = useTaskReviewsStore.getState().reviews;
    const settled = settledReviews(
      stored,
      sections,
      readFocusedHostNotificationPresenceEntity()?.epicId ?? null,
    );
    if (settled !== stored) useTaskReviewsStore.setState({ reviews: settled });
  }, [enabled, sections]);
  const marks = useMemo(
    () => reviewMarksOf(sections, reviews, new Set(workingIds)),
    [sections, reviews, workingIds],
  );
  return enabled ? marks : null;
}

/**
 * Marks finished tasks reviewed, which also marks the notifications of their
 * finish read, as opening them would. Mounted with a finished task's menu, so
 * the list itself reads no notification feed.
 */
export function useMarkReviewed(
  marks: ReadonlyMap<string, TaskReviewMark>,
): (epicIds: ReadonlyArray<string>) => void {
  const rows = useMergedNotificationRows();
  const { markAsRead } = useMergedNotificationsActions();
  const consume = use(NotificationConsumptionContext);
  return (epicIds) => {
    for (const epicId of epicIds) {
      const mark = marks.get(epicId);
      if (mark === undefined) continue;
      const unread = unreadOutcomesOf(rows, epicId);
      useTaskReviewsStore.setState((state) => ({
        reviews: {
          ...state.reviews,
          [epicId]: {
            outcome: mark.outcome,
            at: latestOf([mark.at, ...unread.map((entry) => entry.createdAt)]),
            reviewed: true,
          },
        },
      }));
      for (const entry of unread) markAsRead(entry);
      // A finish can be known from the task's indicator alone.
      if (unread.length === 0) {
        consume?.({ originHostId: null, entity: { epicId } });
      }
    }
  };
}

function latestOf(times: ReadonlyArray<number | null>): number | null {
  const known = times.filter((time) => time !== null);
  return known.length === 0 ? null : Math.max(...known);
}

/** The unread rows that say the task finished or failed. */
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
