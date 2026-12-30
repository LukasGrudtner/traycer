import { useMemo, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useShallow } from "zustand/react/shallow";
import type { Project } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { ProjectRow } from "./project-row";

// Held here: options made in a render give every row below new drag context.
const DRAG_SENSOR_OPTIONS = { activationConstraint: { distance: 4 } };
const DRAG_MODIFIERS = [restrictToVerticalAxis];

/**
 * The active projects as rows, reordered by dragging. Its drag context is its
 * own, apart from the strip's, so a project row never lands among the tabs.
 */
export function ProjectList(props: {
  readonly projects: readonly Project[];
  readonly className: string;
  readonly onPicked: () => void;
}): ReactNode {
  const { projects, className, onPicked } = props;
  const openTaskIds = useOpenTaskIds();
  const sensors = useSensors(useSensor(PointerSensor, DRAG_SENSOR_OPTIONS));
  const projectIds = useMemo(
    () => projects.map((project) => project.id),
    [projects],
  );
  const onDragEnd = (event: DragEndEvent): void => {
    const { active, over } = event;
    if (over === null || active.id === over.id) return;
    const from = projectIds.indexOf(String(active.id));
    const to = projectIds.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    useProjectsStore
      .getState()
      .reorderProjects({ projectIds: arrayMove(projectIds, from, to) });
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={DRAG_MODIFIERS}
      onDragEnd={onDragEnd}
    >
      <SortableContext
        items={projectIds}
        strategy={verticalListSortingStrategy}
      >
        <ul className={cn("flex flex-col gap-0.5", className)}>
          {projects.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              openTaskCount={
                project.tasks.filter((task) => openTaskIds.has(task.taskId))
                  .length
              }
              onPicked={onPicked}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

/** The tasks open as tabs in this window. */
function useOpenTaskIds(): ReadonlySet<string> {
  const epicIds = useEpicCanvasStore(
    useShallow((state) =>
      state.openTabOrder.flatMap((tabId) => {
        const tab = state.tabsById[tabId];
        return tab === undefined ? [] : [tab.epicId];
      }),
    ),
  );
  return useMemo(() => new Set(epicIds), [epicIds]);
}
