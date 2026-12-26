import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ChevronRight } from "lucide-react";
import { VERTICAL_STRIP_AXIS } from "@/components/epic-canvas/dnd/strip-axis";
import { useMotionEnabled } from "@/lib/animation/use-motion-enabled";
import { useEpicGetTaskContexts } from "@/hooks/epic/use-epic-get-task-contexts-query";
import { useIsMainChatGone } from "@/hooks/projects/use-is-main-chat-gone";
import type { Project } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
import {
  authorizesCloudCapability,
  useAuthStore,
} from "@/stores/auth/auth-store";
import {
  projectGroupKey,
  useSideTabStripStore,
  type SideTabStripState,
} from "@/stores/layout/side-tab-strip-store";
import { useTabVisualOrderStore } from "@/stores/tabs/tab-visual-order-store";
import type { TabStripController } from "../tab-strip-controller";
import { revealSelectedMember } from "../use-strip-scroller";
import {
  ArchivedProjectControls,
  ArchivedProjectList,
} from "./archived-project-list";
import { ProjectRowControls } from "./project-row";
import type { SideStripHandlers } from "./side-strip-item-input";
import { SideStripItem } from "./side-strip-item";
import { SideStripMainChatRow } from "./side-strip-main-chat-row";
import {
  SIDE_STRIP_CURRENT_PROJECT_CLASS,
  SIDE_STRIP_IDLE_FOLD_CLASS,
  SIDE_STRIP_NESTED_ROW_CLASS,
  SIDE_STRIP_PROJECT_CHEVRON_SLOT_CLASS,
  SIDE_STRIP_PROJECT_GROUP_CLASS,
  SIDE_STRIP_PROJECT_HEADER_CLASS,
  SIDE_STRIP_PROJECT_ROWS_END_CLASS,
  SIDE_STRIP_RAIL_SECTION_SEPARATOR_CLASS,
  SIDE_TAB_GROUP_COUNT_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";
import type { SideTabRowVariant } from "./side-tab-row";
import { StripMainChatContext } from "./strip-main-chat-context";
import {
  holdsMainChat,
  projectVisualOrderOf,
  type StripProjectGroup,
} from "./strip-project-groups";
import type { StripItemTabs } from "./strip-item-tabs";
import {
  byUrgency,
  entriesByItemOf,
  idleFoldOf,
  stateTallyOf,
  type StripEntriesByItem,
  type StripStateTally,
} from "./strip-project-states";
import { StripRowIndentContext } from "./strip-row-indent";
import { StripRowMotion } from "./strip-row-motion";
import { holdInPlace, useStripSectionHolds } from "./strip-section-hold";
import { StripSectionsContext } from "./strip-sections-context";
import { StripStateTallyMarks } from "./strip-state-tally";
import { useSideFixedRowsDrawn } from "./use-side-fixed-rows-drawn";
import { useStripProjectGroups } from "./use-strip-project-groups";

/**
 * The By project view's rows: the tabs that are not tasks, then each
 * project's tasks under its header, then the tasks in no project, and the
 * archived projects under their fold. Labels are not drawn, so a collapsed
 * one hides nothing. A row can be dragged out of the strip, and nothing can be
 * dropped in it. The tabs' drawn order is published for the tab-number and
 * next/previous shortcuts, and numbers the Alt-digit badges; folded rows stay in
 * it, as a collapsed label's tabs do in Tabs only.
 *
 * In a group the tasks that need the person come first, then the finished, the
 * working and the idle, which fold to a count, and a task that changes state
 * moves there as it does in the Activity view: not from under the pointer. Each
 * header tallies its tasks' states.
 *
 * A project's main chat leads its rows, ahead of that order and never in the
 * idle fold, with a row of its own while no item of its run holds it.
 *
 * A header folds its rows away, and the group that holds the active tab is
 * marked. A tab that becomes active, or moves to another group while active,
 * opens its group, as activating a tab opens a collapsed label.
 *
 * The rail draws the same runs as tiles, a hairline before each project's and
 * no header, and nothing for a project with no open tab.
 */
export function SideStripProjectRows(props: {
  readonly controller: TabStripController;
  readonly handlers: SideStripHandlers;
  readonly variant: SideTabRowVariant;
  /** The list's scrolling element, `null` until it mounts. */
  readonly scroller: HTMLDivElement | null;
}): ReactNode {
  const { controller, handlers, variant, scroller } = props;
  const unsorted = useStripProjectGroups(controller);
  const sections = use(StripSectionsContext);
  const holds = useStripSectionHolds(scroller);
  const entries = useMemo(
    () => entriesByItemOf(holdInPlace(sections, holds)),
    [sections, holds],
  );
  const groups = useMemo(
    () => byUrgency(unsorted, entries),
    [unsorted, entries],
  );
  const placements = useMemo(
    () => new Map([...entries].map(([id, entry]) => [id, entry.section])),
    [entries],
  );
  const slide = useMotionEnabled();
  const { keys, offsets } = useMemo(
    () => projectVisualOrderOf(groups),
    [groups],
  );
  useEffect(() => {
    useTabVisualOrderStore.setState({ keys });
    return () => {
      useTabVisualOrderStore.setState({ keys: null });
    };
  }, [keys]);
  const fixedRowsDrawn = useSideFixedRowsDrawn(
    controller.homeTabDrawn,
    controller.tracy,
  );
  // A split's two halves are two tabs under one item.
  const activeItem = controller.layoutItems.find(
    (item) => item.id === controller.activeItemId,
  );
  useActiveRowShown({
    groups,
    activeItemId: controller.activeItemId,
    activeSide: activeItem?.kind === "split" ? activeItem.focusedSide : null,
    scroller,
  });
  const rail = variant === "collapsed";
  const drawn = rail
    ? groups.filter((group) => group.items.length > 0)
    : groups;
  const goneMainChatTaskIds = useGoneMainChatTaskIds(groups, rail);
  return (
    <StripRowMotion scroller={scroller} placements={placements} slide={slide}>
      {drawn.map((group, index) => {
        // With no fixed row above the list, the top block's divider already
        // stands where the first run's hairline would.
        const marked = rail && isHeaded(group) && (index > 0 || fixedRowsDrawn);
        return (
          <ProjectGroupRun
            key={keyOf(group)}
            group={group}
            variant={variant}
            marked={marked}
            memberOffsets={offsets}
            entries={entries}
            controller={controller}
            handlers={handlers}
            goneMainChatTaskIds={goneMainChatTaskIds}
          />
        );
      })}
      {rail ? null : (
        // The list's own inset is the fold's already.
        <div className="-mx-2 shrink-0">
          <ArchivedProjectList onPicked={stayPut} />
        </div>
      )}
    </StripRowMotion>
  );
}

/**
 * The tasks behind the main chats' own rows that are gone, asked about in one
 * go. The rail draws no such row, so it asks about none.
 */
function useGoneMainChatTaskIds(
  groups: ReadonlyArray<StripProjectGroup>,
  rail: boolean,
): ReadonlySet<string> {
  const userId = useAuthStore((state) => state.contextMetadata?.userId ?? null);
  const cloudAuthorized = useAuthStore((state) =>
    authorizesCloudCapability(state.status),
  );
  const mainChats = useMemo(
    () =>
      rail
        ? []
        : groups.flatMap((group) =>
            group.kind === "project" && group.unlistedMainChat !== null
              ? [group.unlistedMainChat]
              : [],
          ),
    [groups, rail],
  );
  const taskIds = useMemo(
    () => mainChats.map((mainChat) => mainChat.taskId),
    [mainChats],
  );
  const { resolutionsById } = useEpicGetTaskContexts(taskIds, userId, {
    enabled: cloudAuthorized,
  });
  const isMainChatGone = useIsMainChatGone();
  return new Set(
    mainChats
      .filter((mainChat) =>
        isMainChatGone(mainChat, resolutionsById.get(mainChat.taskId)),
      )
      .map((mainChat) => mainChat.taskId),
  );
}

/**
 * Keeps the active tab's row drawn and in view through the changes that are
 * not an activation the strip's scroller reveals on.
 */
function useActiveRowShown(input: {
  readonly groups: ReadonlyArray<StripProjectGroup>;
  readonly activeItemId: string | null;
  /** The active split's focused half, `null` for a lone tab. */
  readonly activeSide: string | null;
  readonly scroller: HTMLDivElement | null;
}): void {
  const { groups, activeItemId, activeSide, scroller } = input;
  const holding = groups.find((group) =>
    group.items.some((item) => item.itemId === activeItemId),
  );
  // The group under a header that holds the active tab.
  const activeGroup =
    holding !== undefined && isHeaded(holding) ? holding : null;
  const activeGroupKey = activeGroup === null ? null : keyOf(activeGroup);
  const activeFolded = useSideTabStripStore(
    (state) => activeGroup !== null && isStoredFolded(state, activeGroup),
  );
  // On the change only, so the person can still fold the group afterwards.
  // Mounting counts: after a restart the active tab's group is open.
  const openActiveGroup = useEffectEvent((): void => {
    if (activeGroup !== null && activeFolded) storeFold(activeGroup, false);
  });
  useLayoutEffect(() => {
    openActiveGroup();
  }, [activeItemId, activeSide, activeGroupKey]);
  // The row also moves with no activation to reveal it on: its task is filed,
  // its draft changes project, the strip switches to this view, or its group
  // opens.
  useLayoutEffect(() => {
    if (scroller !== null) {
      revealSelectedMember(scroller, VERTICAL_STRIP_AXIS);
    }
  }, [activeGroupKey, activeFolded, scroller]);
}

function isStoredFolded(
  state: SideTabStripState,
  group: HeadedProjectGroup,
): boolean {
  return group.kind === "project"
    ? state.foldedProjectIds.includes(group.project.id)
    : state.noProjectFolded;
}

function storeFold(group: HeadedProjectGroup, folded: boolean): void {
  const store = useSideTabStripStore.getState();
  if (group.kind === "project") {
    store.setProjectFolded(group.project.id, folded);
  } else {
    store.setNoProjectFolded(folded);
  }
}

function keyOf(group: StripProjectGroup): string {
  if (group.kind === "other") return group.kind;
  return projectGroupKey(group.kind === "project" ? group.project.id : null);
}

/** A project's run, or the tasks in none under their own header. */
type HeadedProjectGroup = Extract<
  StripProjectGroup,
  { readonly kind: "project" | "no-project" }
>;

/**
 * Whether the group opens with a header: under it when expanded, and on the
 * rail with a hairline.
 */
function isHeaded(group: StripProjectGroup): group is HeadedProjectGroup {
  return (
    group.kind === "project" || (group.kind === "no-project" && group.headed)
  );
}

interface ProjectGroupProps {
  readonly group: StripProjectGroup;
  readonly variant: SideTabRowVariant;
  /** Tabs drawn before each item, for its Alt-digit badge. */
  readonly memberOffsets: ReadonlyMap<string, number>;
  readonly entries: StripEntriesByItem;
  readonly controller: TabStripController;
  readonly handlers: SideStripHandlers;
}

function ProjectGroupRun(
  props: ProjectGroupProps & {
    /** A rail run that opens with its hairline. */
    readonly marked: boolean;
    readonly goneMainChatTaskIds: ReadonlySet<string>;
  },
): ReactNode {
  const { marked, goneMainChatTaskIds, ...groupProps } = props;
  const { group, variant, entries, controller } = groupProps;
  // The rail has no headers, so no fold and no mark.
  const headed = variant === "expanded" && isHeaded(group) ? group : null;
  const storedFold = useSideTabStripStore(
    (state) => headed !== null && isStoredFolded(state, headed),
  );
  const hasRows = hasRowsOf(group);
  // With no rows there is nothing to fold; the stored fold waits for some.
  const folded = storedFold && hasRows;
  const rows = folded ? null : (
    <ProjectGroupBody
      {...groupProps}
      headed={headed}
      goneMainChatTaskIds={goneMainChatTaskIds}
    />
  );
  if (headed === null) {
    return (
      <>
        {marked ? (
          <span
            aria-hidden
            data-testid="side-strip-rail-project-separator"
            className={SIDE_STRIP_RAIL_SECTION_SEPARATOR_CLASS}
          />
        ) : null}
        {rows}
      </>
    );
  }
  const current = headed.items.some(
    (item) => item.itemId === controller.activeItemId,
  );
  const color = headed.kind === "project" ? headed.project.color : null;
  return (
    <div
      // Revealing the active row looks inside a run, not at its whole box.
      data-strip-run
      className={cn(
        SIDE_STRIP_PROJECT_GROUP_CLASS,
        current && SIDE_STRIP_CURRENT_PROJECT_CLASS,
        !folded &&
          hasRows &&
          SIDE_STRIP_PROJECT_ROWS_END_CLASS[current ? "current" : "other"],
      )}
      style={
        {
          "--side-tab-group-color": color ?? "var(--muted-foreground)",
        } as CSSProperties
      }
    >
      <ProjectGroupHeader
        group={headed}
        tally={stateTallyOf(headed.items, entries)}
        hasRows={hasRows}
        folded={folded}
        current={current}
      />
      {rows}
    </div>
  );
}

/** A group's rows, the main chat's own row first while it has one. */
function ProjectGroupBody(
  props: ProjectGroupProps & {
    /** The group when its rows are under a header, else `null`. */
    readonly headed: HeadedProjectGroup | null;
    readonly goneMainChatTaskIds: ReadonlySet<string>;
  },
): ReactNode {
  const { headed, goneMainChatTaskIds, ...groupProps } = props;
  const run = headed?.kind === "project" ? headed : null;
  return (
    <StripRowIndentContext value={headed !== null}>
      <StripMainChatContext value={run?.project.mainChat?.taskId ?? null}>
        {run === null || run.unlistedMainChat === null ? null : (
          <SideStripMainChatRow
            project={run.project}
            mainChat={run.unlistedMainChat}
            gone={goneMainChatTaskIds.has(run.unlistedMainChat.taskId)}
          />
        )}
        <ProjectGroupItems {...groupProps} indented={headed !== null} />
      </StripMainChatContext>
    </StripRowIndentContext>
  );
}

/** A group's rows, its idle tasks behind their "N idle" line. */
function ProjectGroupItems(
  props: ProjectGroupProps & {
    /** Under a header, where the "N idle" line starts too. */
    readonly indented: boolean;
  },
): ReactNode {
  const { group, variant, memberOffsets, entries, controller, handlers } =
    props;
  const groupKey = keyOf(group);
  const idleOpen = useSideTabStripStore((state) =>
    state.openIdleGroupKeys.includes(groupKey),
  );
  // The tabs that are not tasks have no states.
  const states = group.kind === "other" ? null : entries;
  const row = (item: StripItemTabs): ReactNode => {
    const entry = states?.get(item.itemId);
    return (
      <SideStripItem
        key={item.itemId}
        itemId={item.itemId}
        stripIndex={item.stripIndex}
        // Nothing drops into this view, so no row moves aside or is lined.
        offset={0}
        memberOffset={memberOffsets.get(item.itemId) ?? 0}
        isActive={item.itemId === controller.activeItemId}
        dropIndicator={null}
        variant={variant}
        inBlock={false}
        lane={entry?.section ?? null}
        members={entry?.members ?? null}
        handlers={handlers}
      />
    );
  };
  // The rail draws every tile.
  if (states === null || variant === "collapsed") return group.items.map(row);
  // The main chat leads its project's rows and never folds with the idle.
  const leads = (item: StripItemTabs): boolean =>
    group.kind === "project" && holdsMainChat(item, group.project);
  const { shown, idle } = idleFoldOf(
    group.items.filter((item) => !leads(item)),
    states,
    idleOpen ? null : { activeItemId: controller.activeItemId },
  );
  return (
    <>
      {group.items.filter(leads).map(row)}
      {shown.map(row)}
      {idle.length === 0 ? null : (
        <IdleFoldLine
          count={idle.length}
          open={idleOpen}
          indented={props.indented}
          onToggle={() => {
            useSideTabStripStore
              .getState()
              .setIdleGroupOpen(groupKey, !idleOpen);
          }}
        />
      )}
      {idleOpen ? idle.map(row) : null}
    </>
  );
}

/** "N idle", which opens and closes the group's idle tasks under it. */
function IdleFoldLine(props: {
  readonly count: number;
  readonly open: boolean;
  readonly indented: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      data-testid="side-strip-idle-fold"
      aria-expanded={props.open}
      onClick={props.onToggle}
      className={cn(
        SIDE_STRIP_IDLE_FOLD_CLASS,
        props.indented ? SIDE_STRIP_NESTED_ROW_CLASS : "ps-2",
      )}
    >
      <ChevronRight
        aria-hidden
        className={cn("size-3 shrink-0", props.open && "rotate-90")}
      />
      {props.count} idle
    </button>
  );
}

/** A main chat's own row counts as one of its run's. */
function hasRowsOf(group: StripProjectGroup): boolean {
  return (
    group.items.length > 0 ||
    (group.kind === "project" && group.unlistedMainChat !== null)
  );
}

/** A group's header, which is not a tab: the arrows pass it. */
function ProjectGroupHeader(props: {
  readonly group: HeadedProjectGroup;
  readonly tally: StripStateTally;
  readonly hasRows: boolean;
  readonly folded: boolean;
  readonly current: boolean;
}): ReactNode {
  const { group, tally, folded, current } = props;
  // A total beside the states would read as one more of them.
  const stateless = Object.values(tally).every((count) => count === 0);
  // A main chat's own row is no tab: nothing to count.
  const trailing =
    folded && stateless && group.items.length > 0 ? (
      <FoldedCount items={group.items} />
    ) : (
      <StripStateTallyMarks tally={tally} />
    );
  if (group.kind === "project") {
    return (
      <ProjectHeader
        project={group.project}
        hasRows={props.hasRows}
        folded={folded}
        current={current}
        trailing={trailing}
      />
    );
  }
  return (
    <div
      data-testid="side-strip-no-project-header"
      data-project-header
      className={cn(
        SIDE_STRIP_PROJECT_HEADER_CLASS,
        // A headed "No project" always has rows.
        "flex items-end",
      )}
    >
      <FoldChevron
        name="No project"
        folded={folded}
        onToggle={() => {
          storeFold(group, !folded);
        }}
      />
      <span
        aria-current={current ? "true" : undefined}
        className={cn(
          SIDE_TAB_TITLE_CLASS,
          "flex h-8 min-w-0 flex-1 items-center gap-2 ps-1 pe-2 font-medium",
          current ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {/* The dot's width, so the name starts where a project's does. */}
        <span aria-hidden className="size-2.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">No project</span>
        {trailing}
      </span>
    </div>
  );
}

function ProjectHeader(props: {
  readonly project: Project;
  readonly hasRows: boolean;
  readonly folded: boolean;
  readonly current: boolean;
  readonly trailing: ReactNode;
}): ReactNode {
  const { project, folded } = props;
  const setFolded = (next: boolean): void => {
    useSideTabStripStore.getState().setProjectFolded(project.id, next);
  };
  const leading = props.hasRows ? (
    <FoldChevron
      name={project.name}
      folded={folded}
      onToggle={() => {
        setFolded(!folded);
      }}
    />
  ) : (
    <span aria-hidden className={SIDE_STRIP_PROJECT_CHEVRON_SLOT_CLASS} />
  );
  return (
    <div
      data-testid={`side-strip-project-header-${project.id}`}
      data-project-header
      className={SIDE_STRIP_PROJECT_HEADER_CLASS}
    >
      {project.archived ? (
        <ArchivedProjectControls
          project={project}
          note="Archived"
          onPicked={stayPut}
          leading={leading}
          trailing={props.trailing}
          current={props.current}
        />
      ) : (
        <ProjectRowControls
          project={project}
          openTaskCount={0}
          dragListeners={undefined}
          onPicked={stayPut}
          leading={leading}
          trailing={props.trailing}
          current={props.current}
          // So the new task's row is seen.
          onNewTask={() => {
            setFolded(false);
          }}
        />
      )}
    </div>
  );
}

function FoldChevron(props: {
  readonly name: string;
  readonly folded: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      aria-expanded={!props.folded}
      aria-label={`${props.folded ? "Expand" : "Collapse"} ${props.name}`}
      onClick={props.onToggle}
      className={cn(
        SIDE_STRIP_PROJECT_CHEVRON_SLOT_CLASS,
        "rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
      )}
    >
      <ChevronRight
        aria-hidden
        className={cn("size-3", !props.folded && "rotate-90")}
      />
    </button>
  );
}

/** How many idle tabs a folded header hides, a split counting each half. */
function FoldedCount(props: {
  readonly items: ReadonlyArray<StripItemTabs>;
}): ReactNode {
  return (
    <span
      data-testid="side-strip-project-count"
      className={cn(
        SIDE_TAB_GROUP_COUNT_CLASS,
        "shrink-0 font-normal text-muted-foreground",
      )}
    >
      {props.items.flatMap((item) => item.tabs).length}
    </span>
  );
}

/** The strip stays where it is after a header's or the fold's action. */
const stayPut = (): void => undefined;
