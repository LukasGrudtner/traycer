import { useRef, useState, type ReactNode } from "react";
import { ChevronRight, Folders, Plus } from "lucide-react";
import { useColumnOverlayPlacement } from "@/components/layout/column-edge-context";
import { useMobileStripForm } from "@/components/layout/tabs/mobile-strip-form-context";
import { ProjectImportInput } from "@/components/projects/project-import-input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import type { Project } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectActiveProjects,
  useProjectsStore,
  useProjectsWritable,
} from "@/stores/projects/projects-store";
import { ArchivedProjectList } from "./archived-project-list";
import { ProjectList } from "./project-list";
import type { SideTabRowVariant } from "./side-tab-row";
import { SIDE_STRIP_SECTION_HEADER_CLASS } from "./side-strip-tokens";

/**
 * The vertical strip's Projects: every active project, whether or not one of
 * its tasks is open, and the archived ones behind a fold. Expanded, a foldable
 * section between the top block and the task list; on the rail, one button
 * that opens the same list. The phone shell's strip does not draw it.
 */
export function ProjectsSection(props: {
  readonly variant: SideTabRowVariant;
}): ReactNode {
  const mobileForm = useMobileStripForm();
  const projects = useProjectsStore(selectActiveProjects);
  if (mobileForm !== null) return null;
  return props.variant === "collapsed" ? (
    <RailProjects projects={projects} />
  ) : (
    <ExpandedProjects projects={projects} />
  );
}

interface ProjectsProps {
  readonly projects: readonly Project[];
}

function ExpandedProjects(props: ProjectsProps): ReactNode {
  const folded = useSideTabStripStore((state) => state.projectsFolded);
  const setFolded = useSideTabStripStore((state) => state.setProjectsFolded);
  const importInput = useRef<HTMLInputElement>(null);
  return (
    <section
      aria-label="Projects"
      data-testid="side-strip-projects"
      // Non-editable chrome, dimmed while a layout session is live.
      data-layout-passive
      className="flex shrink-0 flex-col border-t border-border/60 pb-1 [-webkit-app-region:no-drag]"
    >
      <div className="flex items-end gap-1 px-2">
        <button
          type="button"
          aria-expanded={!folded}
          data-testid="side-strip-projects-fold"
          onClick={() => {
            setFolded(!folded);
          }}
          className={cn(
            SIDE_STRIP_SECTION_HEADER_CLASS,
            "min-w-0 flex-1 text-muted-foreground hover:text-foreground",
          )}
        >
          <ChevronRight
            aria-hidden
            className={cn("size-3 shrink-0", !folded && "rotate-90")}
          />
          <span className="min-w-0 flex-1 truncate">Projects</span>
        </button>
        <NewProjectButton
          onImport={() => importInput.current?.click()}
          onPicked={ignorePick}
        />
        <ProjectImportInput
          inputRef={importInput}
          onImported={openImportedProject}
        />
      </div>
      {folded ? null : (
        // A long list scrolls here and leaves the task list its room.
        <div className="no-scrollbar max-h-[30dvh] overflow-x-hidden overflow-y-auto overscroll-y-contain">
          {props.projects.length === 0 ? null : (
            <ProjectList
              projects={props.projects}
              className="px-2 py-0.5"
              onPicked={ignorePick}
            />
          )}
          <ArchivedProjectList onPicked={ignorePick} />
        </div>
      )}
    </section>
  );
}

function RailProjects(props: ProjectsProps): ReactNode {
  const placement = useColumnOverlayPlacement("row");
  const [open, setOpen] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const close = (): void => {
    setOpen(false);
  };
  return (
    <div className="flex shrink-0 justify-center pt-2 [-webkit-app-region:no-drag]">
      {/* Outside the popover, which closes while the picker is up. */}
      <ProjectImportInput
        inputRef={importInput}
        onImported={openImportedProject}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <TooltipWrapper
          label={open ? null : "Projects"}
          side={placement?.side ?? "right"}
          sideOffset={6}
          align={placement?.align}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="muted"
              size="nav-tile"
              aria-label="Projects"
              data-layout-passive
              data-testid="side-strip-projects-tile"
            >
              <Folders aria-hidden />
            </Button>
          </PopoverTrigger>
        </TooltipWrapper>
        <PopoverContent
          side={placement?.side ?? "right"}
          align={placement?.align ?? "start"}
          layout="bare"
          className="w-64"
          data-testid="side-strip-projects-popover"
        >
          <div className="flex items-center gap-1 px-2 pt-2">
            <span className="min-w-0 flex-1 truncate px-2 text-overline font-medium tracking-wide text-muted-foreground uppercase">
              Projects
            </span>
            <NewProjectButton
              onImport={() => importInput.current?.click()}
              onPicked={close}
            />
          </div>
          <div className="max-h-[60dvh] overflow-y-auto overscroll-y-contain">
            <ProjectList
              projects={props.projects}
              className="p-2"
              onPicked={close}
            />
            <ArchivedProjectList onPicked={close} />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function NewProjectButton(props: {
  readonly onImport: () => void;
  readonly onPicked: () => void;
}): ReactNode {
  const writable = useProjectsWritable();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="muted"
          size="icon-xs"
          aria-label="New project"
          data-testid="side-strip-new-project"
          disabled={!writable}
        >
          <Plus aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={() => {
            useProjectSurfaceStore.getState().openCreateProject({
              fileTaskId: null,
              fileTaskTitle: null,
              bindDraftId: null,
            });
            props.onPicked();
          }}
        >
          New project…
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            props.onImport();
            props.onPicked();
          }}
        >
          Import…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function openImportedProject(projectId: string): void {
  useProjectSurfaceStore.getState().openProjectPage(projectId, "knowledge");
}

/** The expanded section stays where it is after an action. */
const ignorePick = (): void => undefined;
