import type { HeaderTab } from "@/stores/tabs/types";
import { NO_LIVE_AGENTS } from "../side-tab-live-agents";
import {
  moreUrgentSection,
  regroupEntries,
  type StripSectionEntry,
  type StripSectionGroup,
  type StripTabMember,
  type StripTaskRow,
} from "../strip-sections";

export const IDLE: StripTaskRow = { section: "idle", agents: NO_LIVE_AGENTS };
export const WORKING: StripTaskRow = {
  section: "working",
  agents: { turn: 1, background: 0, coverage: "covered" },
};

export function waiting(createdAt: number | null): StripTaskRow {
  return {
    section: "needs-you",
    reason: "reply",
    agentTitle: null,
    count: 1,
    createdAt,
  };
}

export function finished(
  outcome: "done" | "failed",
  at: number | null,
): StripTaskRow {
  return { section: "to-review", outcome, at, agents: NO_LIVE_AGENTS };
}

export function epicTab(id: string): HeaderTab {
  return {
    kind: "epic",
    id,
    epicId: id,
    hostId: null,
    route: "/",
    name: id,
    icon: null,
    canClose: true,
    canDuplicate: false,
    canOpenInNewWindow: false,
  };
}

/**
 * The strip's sections over `items`, in strip order: each one a task's row by
 * its epic id, or a split's two. An item's id is its epic ids joined by "+".
 */
export function sectionsOf(
  items: ReadonlyArray<Readonly<Record<string, StripTaskRow>>>,
): ReadonlyArray<StripSectionGroup> {
  return regroupEntries(
    items.map((rows, stripIndex): StripSectionEntry => {
      const members = Object.entries(rows).map(([id, row]): StripTabMember => ({
        tab: epicTab(id),
        row,
      }));
      return {
        kind: "tabs",
        itemId: Object.keys(rows).join("+"),
        stripIndex,
        section: members
          .map((member) => member.row.section)
          .reduce(moreUrgentSection),
        group: null,
        members,
      };
    }),
  );
}
