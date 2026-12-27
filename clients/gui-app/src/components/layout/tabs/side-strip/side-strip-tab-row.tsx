import { use, type ReactNode } from "react";
import { useTopLevelStripPairPreview } from "@/components/epic-canvas/dnd/dnd-store";
import { MainChatGlyph } from "@/components/projects/main-chat-label";
import { TaskWorkspaceSummary } from "@/components/session-summary/task-workspace-summary";
import { TaskCardRequests } from "@/components/session-summary/task-requests-summary";
import { LeaderDigitBadge } from "@/components/ui/leader-digit-badge";
import { leaderDigitFor } from "@/components/ui/leader-digit-shortcuts";
import { useEpicActivityStatus } from "@/hooks/epic/use-epic-activity-status";
import { useRegisteredEpicTitleGenerating } from "@/lib/epic-selectors";
import type { NotificationIndicatorState } from "@/stores/notifications/notification-indicator-state";
import { useTaskRequests } from "@/stores/session-summary/last-request-store";
import type { HeaderTab } from "@/stores/tabs/types";
import {
  StripTabContextMenu,
  StripTabTitleInput,
} from "../strip-tab-item-parts";
import type { TabReviewItems } from "../tab-strip-context-menu";
import { TabLeadingIcon } from "../tab-leading-icon";
import type { StripTabItem, StripTabItemInput } from "../use-strip-tab-item";
import { useLiveAgentsInStrip } from "./strip-agents-mode";
import type { SideTabLiveAgents } from "./agent-meter";
import { useSideTabLiveAgents } from "./side-tab-live-agents";
import { railBadgeOf, type RailBadgeKind } from "./rail-badge-kind";
import type { DropIndicator } from "./side-strip-item-input";
import { SIDE_TAB_TITLE_INPUT_CLASS } from "./side-strip-tokens";
import { RailSectionCard } from "./strip-section-detail";
import { StripReviewContext } from "./strip-review-context";
import {
  projectRowStatusOf,
  projectRowStyleOf,
  sectionStyleOf,
  taskStatusOf,
  twoLineRowOf,
} from "./strip-section-row";
import type { StripTaskRow } from "./strip-sections";
import { taskMarkOf } from "./strip-project-states";
import { StripTaskMark } from "./strip-task-mark";
import { useTaskTime } from "./use-task-time";
import {
  stripAgentGroupId,
  stripTaskRowId,
  type StripTaskGroup,
} from "./strip-task-group";
import {
  SideTabRow,
  type SideTabDisclosure,
  type SideTabRowProps,
  type SideTabRowShape,
  type SideTabRowVariant,
} from "./side-tab-row";
import { SplitPairPreview } from "../split-pair-preview";
import { SideTabHoverCardBody } from "./side-tab-hover-card";
import { StripMainChatContext } from "./strip-main-chat-context";
import { joinedAttribute, type SheetJoin } from "./side-tab-join";
import { sideTabTileOf, sideTabTitleIconOf } from "../tab-identity";

/**
 * One task tab's row over its `useStripTabItem` result, inside the tab's own
 * menu. The menu's trigger is a box-less wrapper, because the row takes its
 * element props through `frame` rather than as its own props.
 */
export function SideStripTabRow(props: {
  readonly item: Omit<StripTabItem, "rootRef">;
  readonly rootRef: (node: HTMLDivElement | null) => void;
  readonly input: StripTabItemInput;
  readonly variant: SideTabRowVariant;
  /** A row of its own, or a half of a split pair's row. */
  readonly shape: SideTabRowShape;
  /** The row sits in its group's block or column, which carries the group's colour. */
  readonly inBlock: boolean;
  readonly dropIndicator: DropIndicator;
  /** How this row joins its task's sheet; `null` for a plain row. */
  readonly joined: SheetJoin | null;
  /** The agents nested under this row, whose chevron and state it carries. */
  readonly group: StripTaskGroup | null;
  /**
   * The task's state and what it draws on this row in the Activity and By
   * project views; `null` in the Layered view.
   */
  readonly section: StripTaskRow | null;
}): ReactNode {
  const { item, input, rootRef } = props;
  const { tab, isActive } = input;
  const epicId = tab.kind === "epic" ? tab.epicId : null;
  const isMainChat = useIsMainChatTask(epicId);
  const activityStatus = useEpicActivityStatus(epicId);
  const titleGenerating = useRegisteredEpicTitleGenerating(epicId);
  const pairPreview = useTopLevelStripPairPreview(tab.kind, tab.id);
  const agents = useSideTabLiveAgents(epicId);
  // The Activity view shows a task's agents and state in the strip itself, so
  // its card is only what the row does not say: the person's requests in the
  // task, and the full title of a name the row cuts short.
  const titleOnlyCard = useLiveAgentsInStrip();
  const cardOnOverflow = useCardOnOverflow(epicId, titleOnlyCard);
  const groupDisclosure = props.group?.disclosure ?? null;
  const row = props.section;
  const indicator = withKeptOutcome(item.indicatorState, row);
  const badge = railBadgeOf(indicator);
  const review = useTabReview(epicId, row);
  const half = props.shape !== "row";
  const taskTime = useTaskTime(epicId, row);
  const inProjectView = use(StripReviewContext) !== null;
  const look = rowLookOf({
    marked: inProjectView && props.variant === "expanded",
    since: taskTime,
    row,
    tab,
    indicator,
    agents,
    activityStatus,
    titleGenerating,
    group: props.group,
    half,
  });
  // The rail's tile falls back on the status glyph for a title with no letter.
  const leading = (
    <TabLeadingIcon
      icon={tab.icon}
      identity={null}
      titleGenerationPending={titleGenerating}
      activityStatus={activityStatus}
      indicatorState={indicator}
      tabId={tab.id}
    />
  );
  const fullCard = fullCardOf({
    tab,
    title: item.displayName,
    // Neither has a second line that says it.
    asked:
      props.variant === "collapsed" ||
      (inProjectView && row?.section === "needs-you"),
    row,
    badge,
    agents,
  });
  return (
    <StripTabContextMenu item={item} input={input} review={review}>
      <div className="contents">
        <SideTabRow
          frame={{
            ...item.dragListeners,
            ...item.rootProps,
            ...joinedAttribute(props.joined),
            id: stripTaskRowId(tab.id),
            ...(groupDisclosure === null
              ? {}
              : {
                  "aria-expanded": groupDisclosure.expanded,
                  "aria-controls": stripAgentGroupId(tab.id),
                }),
            ref: rootRef,
            className: "cursor-pointer [-webkit-app-region:no-drag]",
          }}
          variant={props.variant}
          shape={props.shape}
          active={isActive}
          session={sessionOf(tab, isActive)}
          tint={item.appearance?.color ?? null}
          inBlock={props.inBlock}
          mark={look.mark}
          titleIcon={rowTitleIconOf({
            appearance: item.appearance,
            icon: tab.icon,
            isMainChat,
          })}
          tile={
            // The session tab is a mode with its own icon, never a monogram.
            tab.kind === "sample-workspace"
              ? { kind: "icon", icon: leading }
              : sideTabTileOf({
                  appearance: item.appearance,
                  title: item.displayTab.name,
                  titleGenerating,
                  fallback: leading,
                })
          }
          badge={badge}
          agents={agents}
          status={look.status}
          section={look.section}
          disclosure={disclosureOf(groupDisclosure, tab.id, item.displayName)}
          title={
            item.rename.isEditing ? (
              <StripTabTitleInput
                item={item}
                tab={tab}
                className={SIDE_TAB_TITLE_INPUT_CLASS}
              />
            ) : (
              item.displayName
            )
          }
          hoverCardBody={
            titleOnlyCard ? (
              <TitleOnlyCard
                title={item.displayName}
                taskId={epicId}
                hostId={tab.kind === "epic" ? tab.hostId : null}
              />
            ) : (
              fullCard
            )
          }
          hoverCardOnOverflow={cardOnOverflow}
          leaderBadge={leaderBadgeOf(item)}
          close={{
            label: `Close ${item.displayName}`,
            testId: `tab-close-${tab.kind}-${tab.id}`,
            disabled: !item.canClose,
            onClose: item.close,
          }}
          dropIndicator={props.dropIndicator}
          pairPreview={
            pairPreview === null ? null : (
              <SplitPairPreview
                placement="side"
                side={pairPreview}
                title={item.displayName}
                testId="side-tab-pair-preview"
              />
            )
          }
          dragSource={item.isDragging}
        />
      </div>
    </StripTabContextMenu>
  );
}

/**
 * Whether the row's card opens only when its name is cut short: the card shows
 * the title alone and has none of the person's requests to add.
 */
function useCardOnOverflow(
  epicId: string | null,
  titleOnlyCard: boolean,
): boolean {
  const requestsKnown = useTaskRequests(epicId) !== null;
  return titleOnlyCard && !requestsKnown;
}

function disclosureOf(
  disclosure: StripTaskGroup["disclosure"],
  tabId: string,
  title: string,
): SideTabDisclosure | null {
  if (disclosure === null) return null;
  const { expanded, animate, toggle } = disclosure;
  return {
    expanded,
    animate,
    controlsId: stripAgentGroupId(tabId),
    label: `${expanded ? "Hide" : "Show"} agents in ${title}`,
    onToggle: toggle,
  };
}

function leaderBadgeOf(
  item: Pick<StripTabItem, "leaderBadge">,
): ReactNode | null {
  const { leaderBadge } = item;
  if (leaderBadge === null) return null;
  const digit = leaderDigitFor(leaderBadge.index);
  return (
    <LeaderDigitBadge
      digit={digit}
      modifier={leaderBadge.modifier}
      ariaLabel={leaderBadge.hint}
      testId={`tab-digit-${digit}`}
      className={undefined}
    />
  );
}

/** What a task's state draws on its row: its mark, its status and its style. */
function rowLookOf(
  input: Omit<Parameters<typeof taskStatusOf>[0], "tabId"> & {
    readonly tab: HeaderTab;
    /** Its state is a mark, as in the By project view. */
    readonly marked: boolean;
    readonly since: number | null;
  },
): Pick<SideTabRowProps, "mark" | "status" | "section"> {
  const { tab, marked, since, ...rest } = input;
  const { row, half, group, indicator } = rest;
  // A tab that is not a task has no state.
  if (marked && row !== null) {
    return {
      mark: (
        <StripTaskMark mark={tab.kind === "draft" ? null : taskMarkOf(row)} />
      ),
      status: projectRowStatusOf({
        tabId: tab.id,
        indicator,
        // A half has no room for it.
        since: half ? null : since,
      }),
      section: projectRowStyleOf(row),
    };
  }
  return {
    mark: null,
    status: taskStatusOf({ ...rest, tabId: tab.id }),
    section: row === null ? null : sectionStyleOf(row, half, group),
  };
}

/** What marks a finished task reviewed; `null` on any other tab. */
function useTabReview(
  epicId: string | null,
  row: StripTaskRow | null,
): TabReviewItems | null {
  const review = use(StripReviewContext);
  if (review === null || epicId === null || row?.section !== "to-review") {
    return null;
  }
  return {
    onMarkReviewed: () => {
      review.markReviewed(epicId);
    },
    onMarkAllReviewed: review.markAllReviewed,
  };
}

/**
 * A task's indicator with the failure its row still shows: the By project view
 * keeps one after its notifications are read, which clears it here.
 */
function withKeptOutcome(
  indicator: NotificationIndicatorState,
  row: StripTaskRow | null,
): NotificationIndicatorState {
  if (row?.section !== "to-review" || railBadgeOf(indicator) !== null) {
    return indicator;
  }
  return row.outcome === "failed"
    ? { ...indicator, unreadFailure: true }
    : { ...indicator, unreadDone: true };
}

/** Whether the row's task is the main chat of the project it is under. */
function useIsMainChatTask(epicId: string | null): boolean {
  const mainChatTaskId = use(StripMainChatContext);
  return epicId !== null && epicId === mainChatTaskId;
}

/** A chosen icon stays; the main chat's glyph fills an empty slot. */
function rowTitleIconOf(input: {
  readonly appearance: StripTabItem["appearance"];
  readonly icon: HeaderTab["icon"];
  readonly isMainChat: boolean;
}): ReactNode {
  const chosen = sideTabTitleIconOf({
    appearance: input.appearance,
    icon: input.icon,
  });
  if (chosen !== null || !input.isMainChat) return chosen;
  return <MainChatGlyph />;
}

/**
 * The card body a row or tile opens when it is not showing the title alone. The
 * rail's tile and the By project view's row have no second line of their own, so
 * the card of a task that needs the person carries it.
 */
function fullCardOf(input: {
  readonly tab: HeaderTab;
  readonly title: string;
  /** The card says what the task asks or how it finished. */
  readonly asked: boolean;
  readonly row: StripTaskRow | null;
  readonly badge: RailBadgeKind | null;
  readonly agents: SideTabLiveAgents;
}): ReactNode {
  const { tab, title } = input;
  if (tab.kind === "sample-workspace") {
    // A mode, not a task: no agents, so no "Idle" (audit F2).
    return (
      <div
        data-testid="side-tab-hover-card-body"
        className="flex flex-col gap-2"
      >
        <div className="text-ui-sm font-medium text-foreground">{title}</div>
        <div className="text-muted-foreground">Sample workspace</div>
      </div>
    );
  }
  const epicId = tab.kind === "epic" ? tab.epicId : null;
  const hostId = tab.kind === "epic" ? tab.hostId : null;
  const askedRow = input.asked ? twoLineRowOf(input.row) : null;
  if (askedRow !== null) {
    return (
      <RailSectionCard
        title={title}
        projectTaskId={epicId}
        hostId={hostId}
        row={askedRow}
      />
    );
  }
  return (
    <SideTabHoverCardBody
      title={title}
      epicId={epicId}
      projectTaskId={epicId}
      hostId={hostId}
      badge={input.badge}
      agents={input.agents}
    />
  );
}

/** The layout session's own tab (L-163): filled while active, capped at rest. */
function sessionOf(
  tab: HeaderTab,
  isActive: boolean,
): "active" | "rest" | null {
  if (tab.kind !== "sample-workspace") return null;
  return isActive ? "active" : "rest";
}

function TitleOnlyCard(props: {
  readonly title: string;
  readonly taskId: string | null;
  /** The computer the task is on; `null` for the selected one. */
  readonly hostId: string | null;
}): ReactNode {
  return (
    <div data-testid="side-tab-hover-card-body" className="flex flex-col gap-2">
      <div className="text-ui-sm font-medium break-words text-foreground">
        {props.title}
      </div>
      {props.taskId === null ? null : (
        <>
          <TaskCardRequests taskId={props.taskId} />
          <TaskWorkspaceSummary epicId={props.taskId} hostId={props.hostId} />
        </>
      )}
    </div>
  );
}
