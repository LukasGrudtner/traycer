import { createContext } from "react";

/** What a finished task's row offers in the By project view. */
export interface StripReview {
  readonly markReviewed: (epicId: string) => void;
  /** Every finished task of the strip; `null` with fewer than two. */
  readonly markAllReviewed: (() => void) | null;
}

/** `null` outside the By project view, whose menus have the review. */
export const StripReviewContext = createContext<StripReview | null>(null);
