import type { Project, ProjectMainChat } from "@/lib/projects/project-model";
import { selectTaskProject } from "@/stores/projects/projects-store";
import { tabRefKey } from "@/stores/tabs/layout";
import type { StripItemTabs } from "./strip-item-tabs";

/** One run of the By project view's rows. */
export type StripProjectGroup =
  | {
      /** Tabs that are not tasks. */
      readonly kind: "other";
      readonly items: ReadonlyArray<StripItemTabs>;
    }
  | {
      readonly kind: "project";
      readonly project: Project;
      readonly items: ReadonlyArray<StripItemTabs>;
      /**
       * The project's main chat while no item of this run holds its task, so
       * that it needs a row of its own. Its tab may still be open, as the
       * second half of a split listed in another run.
       */
      readonly unlistedMainChat: ProjectMainChat | null;
    }
  | {
      readonly kind: "no-project";
      /** False while no project header is drawn: the rows then take none either. */
      readonly headed: boolean;
      readonly items: ReadonlyArray<StripItemTabs>;
    };

/**
 * The strip's items as the By project view lists them: the tabs that are not
 * tasks, then every active project in the projects' order, then each archived
 * project with an open tab, then the tasks in none. Each run keeps the strip's
 * order, except that a project's main chat leads its run, and a split pair goes
 * where its first tab does.
 */
export function stripProjectGroupsOf(input: {
  readonly items: ReadonlyArray<StripItemTabs>;
  /** Every project, in the person's order. */
  readonly projects: ReadonlyArray<Project>;
  /** The project each New Task draft is bound to, by draft id. */
  readonly draftProjectIds: ReadonlyMap<string, string>;
}): ReadonlyArray<StripProjectGroup> {
  const { items, projects, draftProjectIds } = input;
  const other: StripItemTabs[] = [];
  const unfiled: StripItemTabs[] = [];
  const filed = new Map(
    projects.map((project): [string, StripItemTabs[]] => [project.id, []]),
  );
  for (const item of items) {
    const tab = item.tabs[0];
    if (tab.kind !== "epic" && tab.kind !== "draft") {
      other.push(item);
      continue;
    }
    const projectId =
      tab.kind === "epic"
        ? selectTaskProject({ projects }, tab.epicId)?.id
        : draftProjectIds.get(tab.id);
    const run = projectId === undefined ? undefined : filed.get(projectId);
    (run ?? unfiled).push(item);
  }
  const runOf = (project: Project): StripProjectGroup => {
    const run = filed.get(project.id) ?? [];
    const leads = (item: StripItemTabs): boolean =>
      holdsMainChat(item, project);
    return {
      kind: "project",
      project,
      items: [...run.filter(leads), ...run.filter((item) => !leads(item))],
      unlistedMainChat: run.some(leads) ? null : project.mainChat,
    };
  };
  const headed = [
    ...projects.filter((project) => !project.archived).map(runOf),
    ...projects
      .filter(
        (project) =>
          project.archived && (filed.get(project.id)?.length ?? 0) > 0,
      )
      .map(runOf),
  ];
  return [
    ...(other.length === 0 ? [] : [{ kind: "other" as const, items: other }]),
    ...headed,
    ...(unfiled.length === 0
      ? []
      : [
          {
            kind: "no-project" as const,
            headed: headed.length > 0,
            items: unfiled,
          },
        ]),
  ];
}

/** Whether one of the item's tabs is the task of the project's main chat. */
export function holdsMainChat(item: StripItemTabs, project: Project): boolean {
  const taskId = project.mainChat?.taskId;
  return item.tabs.some((tab) => tab.kind === "epic" && tab.epicId === taskId);
}

/**
 * The strip's tabs in the order the groups draw them: each tab's key, and how
 * many tabs come before each item, which the Alt-digit badges count from.
 */
export function projectVisualOrderOf(
  groups: ReadonlyArray<StripProjectGroup>,
): {
  readonly keys: ReadonlyArray<string>;
  readonly offsets: ReadonlyMap<string, number>;
} {
  const keys: string[] = [];
  const offsets = new Map<string, number>();
  for (const item of groups.flatMap((group) => group.items)) {
    offsets.set(item.itemId, keys.length);
    keys.push(...item.tabs.map((tab) => tabRefKey(tab)));
  }
  return { keys, offsets };
}
