import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useTabStripPlacement } from "@/components/layout/tabs/use-tab-strip-placement";
import { useArrangementValue } from "@/lib/layout-overrides";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { stripItemTabsOf, type StripItemsSource } from "./strip-item-tabs";
import {
  stripProjectGroupsOf,
  type StripProjectGroup,
} from "./strip-project-groups";

/**
 * Whether the strip lists its tabs under their projects: expanded under
 * headers, collapsed as the rail's runs of tiles. Never at the top.
 */
export function useProjectGroupedStrip(): boolean {
  const placement = useTabStripPlacement();
  const view = useArrangementValue("sideStripView");
  return placement !== "top" && view === "project";
}

/** The window's strip as the By project view groups it. */
export function useStripProjectGroups(
  controller: StripItemsSource,
): ReadonlyArray<StripProjectGroup> {
  const { headerItemIds, layoutItems, groups, customizations, tabs } =
    controller;
  const items = useMemo(
    () =>
      stripItemTabsOf({
        headerItemIds,
        layoutItems,
        groups,
        customizations,
        tabs,
      }),
    [headerItemIds, layoutItems, groups, customizations, tabs],
  );
  const projects = useProjectsStore((state) => state.projects);
  const draftIds = useMemo(
    () => tabs.flatMap((tab) => (tab.kind === "draft" ? [tab.id] : [])),
    [tabs],
  );
  const draftProjects = useLandingDraftStore(
    useShallow((state) =>
      draftIds.map(
        (id) => landingDraftProjectBinding(state, id)?.projectId ?? null,
      ),
    ),
  );
  return useMemo(
    () =>
      stripProjectGroupsOf({
        items,
        projects,
        draftProjectIds: new Map(
          draftIds.flatMap((id, index): Array<[string, string]> => {
            const projectId = draftProjects[index];
            return projectId === null ? [] : [[id, projectId]];
          }),
        ),
      }),
    [items, projects, draftIds, draftProjects],
  );
}
