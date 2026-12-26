import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { Project } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectArchivedProjects,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { openRowMenuFromKeyboard } from "./open-row-menu-from-keyboard";
import {
  SIDE_TAB_HOVER_CLASS,
  SIDE_TAB_META_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";

/**
 * The archived projects, under their own fold at the end of the Projects list:
 * the way back to restoring or deleting one. Closed each time it appears, and
 * absent while nothing is archived.
 */
export function ArchivedProjectList(props: {
  /** A row's action has taken the person elsewhere. */
  readonly onPicked: () => void;
}): ReactNode {
  const projects = useProjectsStore(selectArchivedProjects);
  const [open, setOpen] = useState(false);
  if (projects.length === 0) return null;
  return (
    <div className="flex flex-col px-2 pb-0.5">
      <button
        type="button"
        aria-expanded={open}
        data-testid="side-strip-archived-projects-fold"
        onClick={() => {
          setOpen(!open);
        }}
        className="flex h-7 w-full items-center gap-1 rounded-md px-2 text-start text-[0.8125rem] text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ChevronRight
          aria-hidden
          className={cn("size-3 shrink-0", open && "rotate-90")}
        />
        <span className="min-w-0 flex-1 truncate">Archived</span>
      </button>
      {open ? (
        <ul className="flex flex-col gap-0.5">
          {projects.map((project) => (
            <ArchivedProjectRow
              key={project.id}
              project={project}
              onPicked={props.onPicked}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ArchivedProjectRow(props: {
  readonly project: Project;
  readonly onPicked: () => void;
}): ReactNode {
  return (
    <li data-testid={`side-strip-archived-project-${props.project.id}`}>
      <ArchivedProjectControls
        project={props.project}
        note={null}
        onPicked={props.onPicked}
        leading={null}
        trailing={null}
        current={false}
      />
    </li>
  );
}

/** An archived project's name as a button that opens its page, and its menu. */
export function ArchivedProjectControls(props: {
  readonly project: Project;
  /** What the button says after the name. */
  readonly note: string | null;
  readonly onPicked: () => void;
  /** A By project header's chevron slot, `null` in the archived list. */
  readonly leading: ReactNode;
  /** What the button ends with: a folded header's hidden rows. */
  readonly trailing: ReactNode;
  /** Whether the project holds the active tab. */
  readonly current: boolean;
}): ReactNode {
  const { project, onPicked } = props;
  // An archived project's page is opened where Restore and Delete are.
  const open = (): void => {
    useProjectSurfaceStore.getState().openProjectPage(project.id, "settings");
    onPicked();
  };
  const restore = (): void => {
    useProjectsStore.getState().setProjectArchived({
      projectId: project.id,
      archived: false,
      now: Date.now(),
    });
  };
  const askToDelete = (): void => {
    useProjectSurfaceStore.getState().openDeleteProject(project.id);
    onPicked();
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn("flex items-center rounded-lg", SIDE_TAB_HOVER_CLASS)}
        >
          {props.leading}
          <button
            type="button"
            aria-current={props.current ? "true" : undefined}
            onClick={open}
            onKeyDown={openRowMenuFromKeyboard}
            className={cn(
              "flex h-8 w-full min-w-0 items-center gap-2 rounded-lg text-start text-muted-foreground outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50",
              props.leading === null ? "px-2" : "ps-1 pe-2",
            )}
          >
            <OrganizationDot color={project.color} />
            <span
              className={cn(
                SIDE_TAB_TITLE_CLASS,
                "min-w-0 flex-1 truncate",
                props.current && "text-foreground",
              )}
            >
              {project.name}
            </span>
            {props.note === null ? null : (
              <span className={cn(SIDE_TAB_META_CLASS, "shrink-0")}>
                {props.note}
              </span>
            )}
            {props.trailing}
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={open}>Open</ContextMenuItem>
        <ContextMenuItem onSelect={restore}>Restore</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={askToDelete}>
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
