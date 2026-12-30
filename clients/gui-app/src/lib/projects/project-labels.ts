import type { QueryClient } from "@tanstack/react-query";
import type { OrganizationView } from "@traycer/protocol/host/organization/contracts";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";

import type { OrganizationContextValue } from "@/hooks/organization/organization-context";
import { isCloseLabel } from "@/hooks/organization/use-task-lifecycle";
import { inTurn } from "@/lib/projects/project-lock";
import type { Project } from "@/lib/projects/project-model";
import { organizationKeys } from "@/lib/query-keys/organization-query-keys";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

export type ProjectLabelAccess = Pick<
  OrganizationContextValue,
  "client" | "userId" | "supported" | "command"
>;

interface TaskLabelling {
  /** The labels the task carries. */
  readonly labels: ReadonlyArray<string>;
  /** Asked for by name, and the person has no such label. */
  readonly unknownLabels: ReadonlyArray<string>;
  /** Could not be put on the task; trying again may work. */
  readonly failedLabels: ReadonlyArray<string>;
}

const VIEW_RETRIES = 4;
const MAX_VIEW_RETRY_DELAY_MS = 8_000;
/** How long one task's labelling waits for the host, all its calls together. */
const LABEL_WAIT_MS = 60_000;

/** Makes a host call within the wait; past it, no further call is made. */
type WithinWait = <Result>(call: () => Promise<Result>) => Promise<Result>;

/**
 * Puts the project's label and the requested ones on a task. A requested name
 * creates no label, and never marks the task as done. Safe to repeat.
 */
export async function labelStartedTask(input: {
  readonly organization: ProjectLabelAccess | null;
  readonly queryClient: QueryClient;
  readonly projectId: string;
  readonly taskId: string;
  readonly labelNames: ReadonlyArray<string>;
}): Promise<TaskLabelling> {
  const { organization, queryClient, projectId, taskId } = input;
  const project = selectProject(useProjectsStore.getState(), projectId);
  // A project called "Done" has no label: it would mark its tasks as done.
  const labelled =
    project === null || marksClosed(project.name, organization?.userId ?? null)
      ? null
      : project;
  const projectName = labelled === null ? [] : [labelled.name];
  const requested = distinctNames(input.labelNames);
  const nothing: TaskLabelling = {
    labels: [],
    unknownLabels: [],
    failedLabels: distinctNames([...projectName, ...requested]),
  };
  if (
    organization === null ||
    !organization.supported ||
    organization.userId === null
  ) {
    return nothing;
  }
  const { userId } = organization;
  const attachLabels = async (within: WithinWait): Promise<TaskLabelling> => {
    const view = await within(() =>
      readTaskView(organization, queryClient, taskId),
    ).catch(() => null);
    if (view === null) return nothing;
    const own = view.catalog.filter(
      (label) => label.kind === "custom" && label.ownerId === userId,
    );
    const wanted: Array<Pick<LabelDefinition, "labelId" | "name">> = [];
    const unknownLabels: string[] = [];
    const failedLabels: string[] = [];
    if (labelled !== null) {
      const label = await projectLabel(organization, labelled, own, within);
      if (label === null) failedLabels.push(labelled.name);
      else wanted.push(label);
    }
    for (const name of requested) {
      const label = own.find(
        (entry) => sameName(entry.name, name) && !isCloseLabel(entry, userId),
      );
      if (label === undefined) {
        // The project's own name is its label, wanted already.
        if (!projectName.some((entry) => sameName(entry, name))) {
          unknownLabels.push(name);
        }
      } else if (!wanted.some((entry) => entry.labelId === label.labelId)) {
        wanted.push(label);
      }
    }
    const carried = Object.hasOwn(view.taskLabels, taskId)
      ? view.taskLabels[taskId].labels
      : [];
    const labels: string[] = [];
    for (const { labelId, name } of wanted) {
      const attached =
        carried.some((label) => label.labelId === labelId) ||
        (await succeeded(
          within(() =>
            organization.command({
              kind: "labels",
              taskId,
              operations: [{ operation: "attach", labelId }],
            }),
          ),
        ));
      (attached ? labels : failedLabels).push(name);
    }
    return { labels, unknownLabels, failedLabels };
  };
  return inTurn(`traycer:project-label:${projectId}`, () =>
    withWait(attachLabels),
  );
}

/** Gives the project's label its new name and colour. */
export async function renameProjectLabel(input: {
  readonly organization: OrganizationContextValue | null;
  readonly before: Project;
  readonly after: Project;
}): Promise<void> {
  const { organization, before, after } = input;
  const { labelId } = after;
  if (before.name === after.name && before.color === after.color) return;
  if (labelId === null || organization === null || !organization.supported) {
    return;
  }
  const { userId } = organization;
  const view = organization.readView();
  let current = before.name;
  if (view?.ready === true) {
    const known = view.catalog.find((label) => label.labelId === labelId);
    if (known === undefined) return;
    current = known.name;
  }
  // As "Done" the label would mark every task that carries it, and one already
  // named that is the person's mark, not the project's to rename.
  if (marksClosed(after.name, userId) || marksClosed(current, userId)) return;
  // `organization.command` says what went wrong.
  await succeeded(
    organization.command({
      kind: "catalog",
      command: {
        operation: "update",
        labelId,
        name: after.name,
        color: after.color,
      },
    }),
  );
}

/** The label that stands for the project, made when there is none. */
async function projectLabel(
  organization: ProjectLabelAccess,
  project: Project,
  own: ReadonlyArray<LabelDefinition>,
  within: WithinWait,
): Promise<Pick<LabelDefinition, "labelId" | "name"> | null> {
  const usable = own.filter(
    (label) => !isCloseLabel(label, organization.userId),
  );
  const existing =
    usable.find((label) => label.labelId === project.labelId) ??
    usable.find((label) => sameName(label.name, project.name));
  const labelId = existing?.labelId ?? crypto.randomUUID();
  if (existing === undefined) {
    const created = await succeeded(
      within(() =>
        organization.command({
          kind: "catalog",
          command: {
            operation: "create",
            labelId,
            name: project.name,
            color: project.color,
          },
        }),
      ),
    );
    if (!created) return null;
  }
  useProjectsStore
    .getState()
    .setProjectLabel({ projectId: project.id, labelId, now: Date.now() });
  return { labelId, name: existing?.name ?? project.name };
}

/** The person's labels and the task's, once the host can say what they are. */
function readTaskView(
  organization: ProjectLabelAccess,
  queryClient: QueryClient,
  taskId: string,
): Promise<OrganizationView> {
  const { client, userId } = organization;
  return queryClient.fetchQuery({
    queryKey: organizationKeys.taskLabelsReady(
      client.getActiveHostId(),
      userId,
      taskId,
    ),
    queryFn: async () => {
      const view = await client.request("organization.read", {
        taskIds: [taskId],
      });
      // A task just made is not ready until the host has taken it in.
      if (!view.ready) throw new Error("Task labels are not loaded.");
      return view;
    },
    retry: VIEW_RETRIES,
    retryDelay: (attempt) =>
      Math.min(1_000 * 2 ** attempt, MAX_VIEW_RETRY_DELAY_MS),
    staleTime: 0,
    gcTime: 0,
    networkMode: "always",
  });
}

/** Whether the person's own label of this name would close a task. */
function marksClosed(name: string, userId: string | null): boolean {
  return (
    userId !== null &&
    isCloseLabel(
      {
        ownerId: userId,
        labelId: "",
        kind: "custom",
        systemKey: null,
        name,
        color: null,
        version: "0",
      },
      userId,
    )
  );
}

/**
 * Runs `work` with one wait shared by its host calls, so a call that never
 * answers cannot keep the lock `work` runs under. A call given up on is not
 * recalled.
 */
async function withWait<Result>(
  work: (within: WithinWait) => Promise<Result>,
): Promise<Result> {
  let timer = 0;
  let over = false;
  const wait = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      over = true;
      reject(new Error("The host did not answer."));
    }, LABEL_WAIT_MS);
  });
  // It may end between two calls, with nothing awaiting it.
  wait.catch(() => undefined);
  try {
    return await work((call) => (over ? wait : Promise.race([call(), wait])));
  } finally {
    window.clearTimeout(timer);
  }
}

function succeeded(command: Promise<unknown>): Promise<boolean> {
  return command.then(
    () => true,
    () => false,
  );
}

function sameName(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

function distinctNames(names: ReadonlyArray<string>): string[] {
  return names
    .map((name) => name.trim())
    .filter(
      (name, index, all) =>
        name !== "" &&
        all.findIndex((other) => sameName(other, name)) === index,
    );
}
