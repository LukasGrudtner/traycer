import type { ReactNode } from "react";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import { cn } from "@/lib/utils";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * The project a task is filed in, as a chip: its colour dot and name, muted for
 * an archived project. Nothing for a task in none. A press opens the project's
 * page; `inert` leaves the press to what is under the chip.
 */
export function ProjectChip(props: {
  readonly taskId: string;
  readonly inert: boolean;
  /** Whether Tab reaches the chip; a list that is one Tab stop says no. */
  readonly tabStop: boolean;
  readonly className: string;
}): ReactNode {
  const project = useProjectsStore((state) =>
    selectTaskProject(state, props.taskId),
  );
  if (project === null) return null;
  const content = (
    <>
      <OrganizationDot color={project.color} />
      <span className="truncate">{project.name}</span>
    </>
  );
  const className = cn(
    "flex min-w-0 shrink items-center gap-1 rounded border border-border px-1.5 py-0.5 text-ui-xs text-muted-foreground",
    project.archived && "opacity-50",
    props.className,
  );
  if (props.inert) {
    return (
      <span
        aria-label={project.name}
        data-archived={project.archived || undefined}
        className={className}
      >
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      tabIndex={props.tabStop ? 0 : -1}
      aria-label={project.name}
      data-archived={project.archived || undefined}
      className={cn(
        className,
        "pointer-events-auto outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
      )}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        useProjectSurfaceStore.getState().openProjectPage(project.id, "tasks");
      }}
    >
      {content}
    </button>
  );
}
