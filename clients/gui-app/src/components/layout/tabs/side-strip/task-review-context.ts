import { createContext } from "react";
import type { TaskReviewMark } from "./strip-task-reviews";

/**
 * The finished tasks not reviewed yet, by epic id, as Group by Project's rows
 * and menus read them; `null` under any other grouping, whose rows keep no
 * finish.
 */
export const TaskReviewContext = createContext<ReadonlyMap<
  string,
  TaskReviewMark
> | null>(null);
