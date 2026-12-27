import { useId, type ReactNode } from "react";
import { Check, Plus, X } from "lucide-react";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import { useIsMobileViewport } from "@/hooks/ui/use-mobile-viewport";
import type { Project } from "@/lib/projects/project-model";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import {
  putLandingDraftInProject,
  setLandingDraftProject,
} from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectActiveProjects,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * The start page's Projects: a wrapping line of one chip per active project,
 * with "New project" at its end. A chip's "+" puts the page's draft in that
 * project; the one it is in is marked, with a way out of it in the "+"'s place.
 * A phone viewport does not draw it.
 */
export function ProjectsRow(props: { readonly draftId: string }): ReactNode {
  const isMobile = useIsMobileViewport();
  const projects = useProjectsStore(selectActiveProjects);
  const draftProjectId = useLandingDraftStore(
    (state) =>
      landingDraftProjectBinding(state, props.draftId)?.projectId ?? null,
  );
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
            <ProjectChip
              project={project}
              draftId={props.draftId}
              current={project.id === draftProjectId}
            />
          </li>
        ))}
        <li>
          <Button
            type="button"
            variant="muted"
            size="sm"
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

function ProjectChip(props: {
  readonly project: Project;
  readonly draftId: string;
  /** Whether the page's draft is for this project. */
  readonly current: boolean;
}): ReactNode {
  const { project, draftId, current } = props;
  const variant = current ? "outline-current" : "outline";
  return (
    <ButtonGroup className="max-w-full">
      <Button
        type="button"
        variant={variant}
        size="sm"
        className="min-w-0 shrink"
        aria-current={current ? "true" : undefined}
        onClick={() => {
          useProjectSurfaceStore
            .getState()
            .openProjectPage(project.id, "tasks");
        }}
      >
        <OrganizationDot color={project.color} />
        <span className="max-w-60 min-w-0 truncate">{project.name}</span>
        {current ? <Check aria-hidden /> : null}
      </Button>
      <TooltipWrapper
        label={current ? "Remove this task" : "Add this task"}
        side="top"
        sideOffset={undefined}
        align={undefined}
      >
        <Button
          type="button"
          variant={variant}
          size="icon-sm"
          aria-label={
            current
              ? `Remove this task from ${project.name}`
              : `Add this task to ${project.name}`
          }
          onClick={() => {
            if (current) setLandingDraftProject(draftId, null);
            else putLandingDraftInProject(draftId, project.id);
          }}
        >
          {current ? <X aria-hidden /> : <Plus aria-hidden />}
        </Button>
      </TooltipWrapper>
    </ButtonGroup>
  );
}
