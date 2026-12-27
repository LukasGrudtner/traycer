import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import {
  useMutation,
  useQueryClient,
  type Mutation,
} from "@tanstack/react-query";
import type {
  OrganizationAction,
  OrganizationView,
} from "@traycer/protocol/host/organization/contracts";
import type {
  LabelDefinition,
  TaskLabel,
} from "@traycer/protocol/host/organization/schemas";
import {
  useOrganization,
  type OrganizationContextValue,
} from "@/hooks/organization/organization-context";
import { useHostMutation } from "@/hooks/host/use-host-query";
import { useHostSupportsMethod } from "@/hooks/host/use-host-supports-method";
import { useIsMutatingOf } from "@/hooks/use-mutation-state-of";
import { useRegisteredEpicLocalHome } from "@/lib/epic-selectors";
import { organizationKeys } from "@/lib/query-keys/organization-query-keys";
import { createReportIssueContext } from "@/lib/report-issue-context";
import { reportableErrorToast } from "@/lib/reportable-error-toast";
import { TAB_COLORS } from "@/stores/tabs/tab-groups";

export type TaskLifecycle = "open" | "done" | "dismissed";
export type TaskCloseIntent = Exclude<TaskLifecycle, "open">;

type LabelOperation = Extract<
  OrganizationAction,
  { readonly kind: "labels" }
>["operations"][number];

interface SetTaskLifecycleVariables {
  readonly taskId: string;
  readonly next: TaskLifecycle;
}

/** The label that stands for each way of closing a task. */
const CLOSE_LABELS: Readonly<
  Record<TaskCloseIntent, { readonly name: string; readonly color: string }>
> = {
  done: { name: "Done", color: TAB_COLORS[4].value },
  dismissed: { name: "Dismissed", color: TAB_COLORS[0].value },
};

/**
 * How this label closes a task, `null` when it doesn't. Only the account's own
 * labels count: someone else's on a shared task is theirs.
 */
function closeIntentOf(
  label: LabelDefinition,
  userId: string | null,
): TaskCloseIntent | null {
  if (label.kind !== "custom" || label.ownerId !== userId) return null;
  // Not the locale's lower case: in Turkish "DISMISSED" would not match.
  const name = label.name.trim().toLowerCase();
  if (name === CLOSE_LABELS.done.name.toLowerCase()) return "done";
  return name === CLOSE_LABELS.dismissed.name.toLowerCase()
    ? "dismissed"
    : null;
}

/** The task's labels, `undefined` while they are not loaded. */
function labelsOf(
  view: OrganizationView | null | undefined,
  taskId: string,
): readonly TaskLabel[] | undefined {
  return view?.taskLabels[taskId]?.labels;
}

/** The task's state, "open" while its labels are not loaded. */
export function taskLifecycleOf(
  view: OrganizationView | undefined,
  userId: string | null,
  taskId: string,
): TaskLifecycle {
  const intents = closingLabels(labelsOf(view, taskId) ?? [], userId).map(
    ({ intent }) => intent,
  );
  if (intents.includes("dismissed")) return "dismissed";
  return intents.includes("done") ? "done" : "open";
}

/** Whether the account's labels can be changed right now, for any task. */
function canChangeLabels(
  organization: OrganizationContextValue | null,
): boolean {
  return (
    organization !== null &&
    organization.supported &&
    organization.view?.ready === true
  );
}

/** The changes under way for one task, whichever control started them. */
function pendingFor(taskId: string) {
  return {
    mutationKey: organizationKeys.taskLifecycle(),
    predicate: (mutation: Mutation) => {
      const variables: unknown = mutation.state.variables;
      return (
        typeof variables === "object" &&
        variables !== null &&
        "taskId" in variables &&
        variables.taskId === taskId
      );
    },
  };
}

/** The labels that close the task, each with the state it stands for. */
function closingLabels(
  labels: readonly TaskLabel[],
  userId: string | null,
): readonly {
  readonly label: TaskLabel;
  readonly intent: TaskCloseIntent;
}[] {
  return labels.flatMap((label) => {
    const intent = closeIntentOf(label, userId);
    return intent === null ? [] : [{ label, intent }];
  });
}

/** The account's label for `intent`, created the first time it is needed. */
async function closeLabelId(
  { userId, command }: OrganizationContextValue,
  catalog: readonly LabelDefinition[],
  intent: TaskCloseIntent,
): Promise<string> {
  const existing = catalog.find(
    (label) => closeIntentOf(label, userId) === intent,
  );
  if (existing !== undefined) return existing.labelId;
  const labelId = crypto.randomUUID();
  await command({
    kind: "catalog",
    command: { operation: "create", labelId, ...CLOSE_LABELS[intent] },
  });
  return labelId;
}

/** What takes a task with these labels to `next`, creating a label it needs. */
async function labelOperations(
  organization: OrganizationContextValue,
  held: {
    readonly catalog: readonly LabelDefinition[];
    readonly labels: readonly TaskLabel[];
  },
  next: TaskLifecycle,
): Promise<LabelOperation[]> {
  const operations: LabelOperation[] = [];
  const closing = closingLabels(held.labels, organization.userId);
  if (next !== "open" && !closing.some(({ intent }) => intent === next)) {
    operations.push({
      operation: "attach",
      labelId: await closeLabelId(organization, held.catalog, next),
    });
  }
  for (const { label, intent } of closing) {
    if (intent === next) continue;
    operations.push({
      operation: "remove",
      ownerId: label.ownerId,
      labelId: label.labelId,
    });
  }
  return operations;
}

function toastUnreadableLabels(): void {
  reportableErrorToast(
    "Couldn't read this task's labels. Try again.",
    undefined,
    createReportIssueContext({
      title: "Couldn't read task labels",
      message: null,
      code: null,
      source: "Host",
    }),
  );
}

/**
 * Sets a task's state by its labels, and nothing else. Resolves `true` once
 * the host accepted the change or there was nothing to change, `false` when it
 * was refused or not attempted. A refusal, or labels that couldn't be read, has
 * already been shown to the person.
 *
 * It takes any task, so it cannot know whether one is still local to this
 * computer or may be edited: the caller checks both.
 */
export function useSetTaskLifecycle(): (
  taskId: string,
  next: TaskLifecycle,
) => Promise<boolean> {
  const organization = useOrganization();
  // The organization of the last render, for a change still under way when the
  // app moves to another host: each host has a client of its own.
  const latestOrganization = useRef(organization);
  useLayoutEffect(() => {
    latestOrganization.current = organization;
  }, [organization]);
  const queryClient = useQueryClient();
  const canRead = useHostSupportsMethod(
    organization?.client.getActiveHostId() ?? null,
    "organization.read",
  );
  const { mutateAsync: readOrganization } = useHostMutation({
    client: organization?.client ?? null,
    method: "organization.read",
    mapVariables: (request: { taskIds: string[] }) => request,
    options: { mutationKey: organizationKeys.read() },
  });

  /** What the host holds as of now, `null` when it cannot say. */
  async function readNow(taskId: string): Promise<OrganizationView | null> {
    if (!canRead) return null;
    const answer = await readOrganization({ taskIds: [taskId] }).catch(
      () => null,
    );
    return answer?.ready === true ? answer : null;
  }

  const { mutateAsync } = useMutation({
    mutationKey: organizationKeys.taskLifecycle(),
    // One at a time, so a second change finds the label the first one created.
    scope: { id: "organization-task-lifecycle" },
    mutationFn: async ({ taskId, next }: SetTaskLifecycleVariables) => {
      if (organization === null) throw new Error("Task labels are not loaded.");
      const { client, userId, command } = organization;
      const hostId = client.getActiveHostId();
      // A command resolves once the host accepts it, and the view changes only
      // with a later frame. Asking the host lets a change made right after
      // another one see its labels.
      const answer = await readNow(taskId);
      const current = latestOrganization.current?.client;
      if (
        current?.getActiveHostId() !== hostId ||
        current.getRequestContextUserId() !== userId
      )
        return false;

      const view = queryClient.getQueryData<OrganizationView>(
        organizationKeys.view(hostId, userId),
      );
      const catalog = (answer ?? view)?.catalog;
      if (catalog === undefined) throw new Error("Task labels are not loaded.");
      const labels = labelsOf(answer, taskId) ?? labelsOf(view, taskId);
      // Reopening is only removing, and there is nothing known to remove.
      if (labels === undefined && next === "open") {
        toastUnreadableLabels();
        return false;
      }

      const operations = await labelOperations(
        organization,
        { catalog, labels: labels ?? [] },
        next,
      );
      if (operations.length > 0)
        await command({ kind: "labels", taskId, operations });
      return true;
    },
  });

  const ready = canChangeLabels(organization);
  return useCallback(
    async (taskId, next) => {
      if (!ready || queryClient.isMutating(pendingFor(taskId)) > 0)
        return false;
      // A refused command has already said what went wrong.
      return mutateAsync({ taskId, next }).catch(() => false);
    },
    [ready, mutateAsync, queryClient],
  );
}

export function useTaskLifecycle(taskId: string): {
  readonly state: TaskLifecycle;
  /**
   * False where this task cannot be closed at all: no organization, a host
   * without it, or a task still local to this computer.
   */
  readonly markable: boolean;
  /** Whether it can be changed right now. */
  readonly canChange: boolean;
} {
  const organization = useOrganization();
  const localHome = useRegisteredEpicLocalHome(taskId);
  const pendingFilters = useMemo(() => pendingFor(taskId), [taskId]);
  const pending = useIsMutatingOf(pendingFilters) > 0;
  const markable =
    organization !== null && organization.hostSupport !== false && !localHome;
  return {
    state: taskLifecycleOf(
      organization?.view,
      organization?.userId ?? null,
      taskId,
    ),
    markable,
    canChange: markable && canChangeLabels(organization) && !pending,
  };
}
