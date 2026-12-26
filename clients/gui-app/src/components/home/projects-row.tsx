import { useId, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import { useIsMobileViewport } from "@/hooks/ui/use-mobile-viewport";
import type { Project } from "@/lib/projects/project-model";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectActiveProjects,
  useProjectsStore,
  useProjectsWritable,
} from "@/stores/projects/projects-store";

/**
 * The start page's Projects: a wrapping line of one chip per active project,
 * with "New project" at its end. A phone viewport does not draw it.
 */
export function ProjectsRow(): ReactNode {
  const isMobile = useIsMobileViewport();
  const projects = useProjectsStore(selectActiveProjects);
  const writable = useProjectsWritable();
  const headingId = useId();
  if (isMobile) return null;
  return (
    <section
      data-testid="home-projects-row"
      aria-labelledby={headingId}
      className="mt-7 flex shrink-0 flex-col"
    >
      <h2
        id={headingId}
        className="mb-3 px-1 text-overline font-semibold tracking-[0.06em] text-muted-foreground uppercase"
      >
        Projects
      </h2>
      {/* Many projects scroll here, so Current tasks keeps its room below. */}
      <ul className="flex max-h-[20dvh] flex-wrap items-center gap-2 overflow-y-auto p-1">
        {projects.map((project) => (
          <li key={project.id} className="max-w-full min-w-0">
            <ProjectChip project={project} />
          </li>
        ))}
        <li>
          <Button
            type="button"
            variant="muted"
            size="sm"
            disabled={!writable}
            onClick={() => {
              useProjectSurfaceStore.getState().openCreateProject({
                fileTaskId: null,
                fileTaskTitle: null,
                bindDraftId: null,
              });
            }}
          >
            <Plus aria-hidden />
            New project
          </Button>
        </li>
      </ul>
    </section>
  );
}

function ProjectChip(props: { readonly project: Project }): ReactNode {
  const { project } = props;
  return (
    <ButtonGroup className="max-w-full">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-w-0 shrink"
        onClick={() => {
          useProjectSurfaceStore
            .getState()
            .openProjectPage(project.id, "tasks");
        }}
      >
        <OrganizationDot color={project.color} />
        <span className="max-w-60 min-w-0 truncate">{project.name}</span>
      </Button>
      <TooltipWrapper
        label="New task"
        side="top"
        sideOffset={undefined}
        align={undefined}
      >
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={`New task in ${project.name}`}
          onClick={() => {
            useProjectSurfaceStore
              .getState()
              .requestNewTask(project.id, crypto.randomUUID());
          }}
        >
          <Plus aria-hidden />
        </Button>
      </TooltipWrapper>
    </ButtonGroup>
  );
}
