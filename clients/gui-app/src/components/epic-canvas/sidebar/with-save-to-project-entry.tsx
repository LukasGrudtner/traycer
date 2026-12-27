import type { ReactNode } from "react";
import { Folders } from "lucide-react";
import type {
  SidebarRowMenuEntry,
  SidebarRowMenuTestIds,
} from "@/components/epic-canvas/sidebar/sidebar-row-menu-items";
import { useProjectSaveArtifact } from "@/hooks/projects/use-project-save-artifact-mutation";
import { useIsMutatingOf } from "@/hooks/use-mutation-state-of";
import { projectMutationKeys } from "@/lib/query-keys";
import {
  selectTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

interface SaveToProjectEntryProps {
  readonly epicId: string;
  readonly nodeId: string;
  readonly nodeName: string;
  /** Whether the row is a Markdown artifact; `null` while that is not known. */
  readonly markdown: boolean | null;
  readonly testIds: SidebarRowMenuTestIds;
  readonly children: (entries: ReadonlyArray<SidebarRowMenuEntry>) => ReactNode;
}

/**
 * Hands an artifact row's menu its "Save to project" entry: one for a Markdown
 * artifact of a task filed in an active project, none otherwise. Only the
 * menu of such a task touches TanStack Query. Which component draws the menu
 * turns on the filing alone, so a row that is found not to be Markdown loses
 * the entry without remounting the items of an open menu.
 */
export function WithSaveToProjectEntry(
  props: SaveToProjectEntryProps,
): ReactNode {
  const filed = useProjectsStore((state) => {
    const project = selectTaskProject(state, props.epicId);
    return project !== null && !project.archived;
  });
  return filed ? <SavableEntry {...props} /> : props.children([]);
}

function SavableEntry(props: SaveToProjectEntryProps): ReactNode {
  const { epicId, nodeId, nodeName } = props;
  const save = useProjectSaveArtifact(epicId, nodeId);
  // The menu closes on a pick, so a save still running is read off the cache.
  const saving =
    useIsMutatingOf({
      mutationKey: projectMutationKeys.saveArtifact(epicId, nodeId),
    }) > 0;
  const entry: SidebarRowMenuEntry = {
    kind: "item",
    id: "save-to-project",
    label: "Save to project",
    icon: <Folders className="size-3.5" />,
    disabled: saving || props.markdown === null,
    disabledTooltip: null,
    variant: "default",
    testIds: props.testIds,
    onSelect: () => save.mutate(nodeName),
  };
  return props.children(props.markdown === false ? [] : [entry]);
}
