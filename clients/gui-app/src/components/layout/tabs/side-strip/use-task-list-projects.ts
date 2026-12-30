import { useEffect, useEffectEvent, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import {
  useProjectsStore,
  useProjectsWritable,
} from "@/stores/projects/projects-store";
import {
  projectSectionKey,
  TASK_LIST_NO_PROJECT_KEY,
  type TaskListProjectFiling,
} from "./task-list-grouping";
import type { TaskListTabRow } from "./task-list-tab-rows";

/** Which project each of the strip's tasks and drafts is filed under. */
export function useTaskListProjectFiling(
  rows: readonly TaskListTabRow[],
): TaskListProjectFiling {
  const projects = useProjectsStore((state) => state.projects);
  const draftProjects = useLandingDraftStore(
    useShallow((state) =>
      Object.fromEntries(
        rows.flatMap((row): Array<[string, string]> => {
          if (row.tab.kind !== "draft") return [];
          const binding = landingDraftProjectBinding(state, row.id);
          return binding === null || binding.projectId === null
            ? []
            : [[row.id, binding.projectId]];
        }),
      ),
    ),
  );
  return useMemo(
    () => ({
      projects,
      draftProjectIds: new Map(Object.entries(draftProjects)),
    }),
    [draftProjects, projects],
  );
}

/**
 * The folded sections of the list's grouping. A project's fold is saved with
 * the project, apart from the other groupings' sections.
 */
export function useFoldedSectionKeys(): readonly string[] {
  const groupBy = useSideTabStripStore((state) => state.groupBy);
  const foldedSectionKeys = useSideTabStripStore(
    (state) => state.foldedSectionKeys,
  );
  const foldedProjectIds = useSideTabStripStore(
    (state) => state.foldedProjectIds,
  );
  const noProjectFolded = useSideTabStripStore(
    (state) => state.noProjectFolded,
  );
  const foldedProjectKeys = useMemo(
    () => [
      ...foldedProjectIds.map(projectSectionKey),
      ...(noProjectFolded ? [TASK_LIST_NO_PROJECT_KEY] : []),
    ],
    [foldedProjectIds, noProjectFolded],
  );
  return groupBy === "project" ? foldedProjectKeys : foldedSectionKeys;
}

/**
 * Group by Project unfolds the project of the tab the person switches to.
 * Folding it afterwards is theirs. Nothing is filed until the projects are
 * read, so nothing unfolds before.
 */
export function useUnfoldActiveProject(
  activeItemId: string | null,
  activeSectionKey: string | null,
): void {
  const grouped = useSideTabStripStore((state) => state.groupBy === "project");
  const filed = useProjectsWritable() && grouped;
  const sectionKey = filed ? activeSectionKey : null;
  const foldedKeys = useFoldedSectionKeys();
  const unfold = useEffectEvent((key: string): void => {
    if (!foldedKeys.includes(key)) return;
    useSideTabStripStore.getState().setSectionFolded(key, false);
  });
  useEffect(() => {
    if (sectionKey !== null) unfold(sectionKey);
  }, [activeItemId, sectionKey]);
}
