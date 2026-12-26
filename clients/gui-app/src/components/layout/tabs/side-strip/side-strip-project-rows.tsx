import { useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";
import { VERTICAL_STRIP_AXIS } from "@/components/epic-canvas/dnd/strip-axis";
import type { Project } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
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
import {
  SIDE_STRIP_PROJECT_HEADER_CLASS,
  SIDE_STRIP_RAIL_SECTION_SEPARATOR_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";
import type { SideTabRowVariant } from "./side-tab-row";
import {
  projectVisualOrderOf,
  type StripProjectGroup,
} from "./strip-project-groups";
import { StripRowIndentContext } from "./strip-row-indent";
import { useSideFixedRowsDrawn } from "./use-side-fixed-rows-drawn";
import { useStripProjectGroups } from "./use-strip-project-groups";

/**
 * The By project view's rows: the tabs that are not tasks, then each
 * project's tasks under its header, then the tasks in no project, and the
 * archived projects under their fold. Labels are not drawn, so a collapsed
 * one hides nothing. A row can be dragged out of the strip, and nothing can be
 * dropped in it. The tabs' drawn order is published for the tab-number and next/previous
 * shortcuts, and numbers the Alt-digit badges.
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
  const groups = useStripProjectGroups(controller);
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
  // The active row also moves with no activation to reveal it on: its task is
  // filed, its draft changes project, or the strip switches to this view.
  const activeGroup = groups.find((group) =>
    group.items.some((item) => item.itemId === controller.activeItemId),
  );
  const activeGroupKey = activeGroup === undefined ? null : keyOf(activeGroup);
  useLayoutEffect(() => {
    if (scroller !== null) {
      revealSelectedMember(scroller, VERTICAL_STRIP_AXIS);
    }
  }, [activeGroupKey, scroller]);
  const rail = variant === "collapsed";
  const drawn = rail
    ? groups.filter((group) => group.items.length > 0)
    : groups;
  return (
    <>
      {drawn.map((group, index) => {
        // With no fixed row above the list, the top block's divider already
        // stands where the first run's hairline would.
        const marked =
          rail && startsMarkedRun(group) && (index > 0 || fixedRowsDrawn);
        return (
          <ProjectGroupRows
            key={keyOf(group)}
            group={group}
            variant={variant}
            marked={marked}
            memberOffsets={offsets}
            controller={controller}
            handlers={handlers}
          />
        );
      })}
      {rail ? null : (
        // The list's own inset is the fold's already.
        <div className="-mx-2 shrink-0">
          <ArchivedProjectList onPicked={stayPut} />
        </div>
      )}
    </>
  );
}

function keyOf(group: StripProjectGroup): string {
  return group.kind === "project" ? `project:${group.project.id}` : group.kind;
}

/** Whether the rail parts the group's tiles from those above with a hairline. */
function startsMarkedRun(group: StripProjectGroup): boolean {
  return (
    group.kind === "project" || (group.kind === "no-project" && group.headed)
  );
}

function ProjectGroupRows(props: {
  readonly group: StripProjectGroup;
  readonly variant: SideTabRowVariant;
  /** A rail run that opens with its hairline. */
  readonly marked: boolean;
  /** Tabs drawn before each item, for its Alt-digit badge. */
  readonly memberOffsets: ReadonlyMap<string, number>;
  readonly controller: TabStripController;
  readonly handlers: SideStripHandlers;
}): ReactNode {
  const { group, variant, memberOffsets, controller, handlers } = props;
  const expanded = variant === "expanded";
  const indented = expanded && startsMarkedRun(group);
  return (
    <>
      {expanded ? <ProjectGroupHeader group={group} /> : null}
      {props.marked ? (
        <span
          aria-hidden
          data-testid="side-strip-rail-project-separator"
          className={SIDE_STRIP_RAIL_SECTION_SEPARATOR_CLASS}
        />
      ) : null}
      <StripRowIndentContext value={indented}>
        {group.items.map((item) => (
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
            lane={null}
            members={null}
            handlers={handlers}
          />
        ))}
      </StripRowIndentContext>
    </>
  );
}

/** A group's header, which is not a tab: the arrows pass it. */
function ProjectGroupHeader(props: {
  readonly group: StripProjectGroup;
}): ReactNode {
  const { group } = props;
  if (group.kind === "other") return null;
  if (group.kind === "project") {
    return <ProjectHeader project={group.project} />;
  }
  if (!group.headed) return null;
  return (
    <div
      data-testid="side-strip-no-project-header"
      className={SIDE_STRIP_PROJECT_HEADER_CLASS}
    >
      <span
        className={cn(
          SIDE_TAB_TITLE_CLASS,
          "flex h-8 items-center px-2 font-medium text-muted-foreground",
        )}
      >
        No project
      </span>
    </div>
  );
}

function ProjectHeader(props: { readonly project: Project }): ReactNode {
  const { project } = props;
  return (
    <div
      data-testid={`side-strip-project-header-${project.id}`}
      // Non-editable chrome, dimmed while a layout session is live.
      data-layout-passive
      className={SIDE_STRIP_PROJECT_HEADER_CLASS}
    >
      {project.archived ? (
        <ArchivedProjectControls
          project={project}
          note="Archived"
          onPicked={stayPut}
        />
      ) : (
        <ProjectRowControls
          project={project}
          openTaskCount={0}
          dragListeners={undefined}
          onPicked={stayPut}
        />
      )}
    </div>
  );
}

/** The strip stays where it is after a header's or the fold's action. */
const stayPut = (): void => undefined;
