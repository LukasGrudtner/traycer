import type { ComponentPropsWithRef, ReactNode } from "react";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import { cn } from "@/lib/utils";
import { openRowMenuFromKeyboard } from "./open-row-menu-from-keyboard";
import {
  SIDE_STRIP_PROJECT_HEADER_ROW_CLASS,
  SIDE_STRIP_PROJECT_LINE_CLASS,
  SIDE_STRIP_PROJECT_NAME_CLASS,
  SIDE_TAB_HOVER_CLASS,
  SIDE_TAB_META_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";

/** What a By project header adds to a project's name. */
export interface ProjectHeaderParts {
  /** What a folded one says of the rows it hides; `null` while open. */
  readonly tally: ReactNode;
  /** The disclosure chevron's slot, at the trailing edge. */
  readonly chevron: ReactNode;
}

/**
 * A project's header in the By project view, ending the line that sets it apart
 * from the one above: the line, the "+", the name's button and the chevron. The
 * "+" takes its room from the line, so the name stays put.
 */
export function ProjectHeaderRow(
  props: ComponentPropsWithRef<"div"> & {
    readonly header: ProjectHeaderParts;
    readonly add: ReactNode;
    readonly name: string;
    /** What follows the name: "Archived". */
    readonly note: string | null;
    readonly color: string | null;
    readonly current: boolean;
    readonly onOpen: () => void;
  },
): ReactNode {
  const { header, add, name, note, color, current, onOpen, ...frame } = props;
  return (
    // The context menu's trigger passes its own props through `frame`.
    <div
      {...frame}
      className={cn(
        "group/project-row",
        SIDE_STRIP_PROJECT_HEADER_ROW_CLASS,
        frame.className,
      )}
    >
      <span aria-hidden className={SIDE_STRIP_PROJECT_LINE_CLASS} />
      {add === null ? null : (
        <span className="flex w-0 shrink-0 justify-end group-hover/project-row:w-6 focus-within:w-6 pointer-coarse:w-6">
          {add}
        </span>
      )}
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
        onKeyDown={openRowMenuFromKeyboard}
        className={cn(
          SIDE_STRIP_PROJECT_NAME_CLASS,
          SIDE_TAB_HOVER_CLASS,
          note !== null && "text-muted-foreground",
        )}
      >
        <span
          className={cn(
            SIDE_TAB_TITLE_CLASS,
            "min-w-0 truncate",
            current && "text-foreground",
          )}
        >
          {name}
        </span>
        {note === null ? null : (
          <span className={cn(SIDE_TAB_META_CLASS, "shrink-0 font-normal")}>
            {note}
          </span>
        )}
        <OrganizationDot color={color} />
        {/* Read after the name, drawn before it. A narrow header has no room
            for it beside the "+", which takes its place on hover. */}
        {header.tally === null ? null : (
          <span
            className={cn(
              "order-first flex shrink-0",
              add !== null && "@max-3xs:group-hover/project-row:hidden",
            )}
          >
            {header.tally}
          </span>
        )}
      </button>
      {header.chevron}
    </div>
  );
}
