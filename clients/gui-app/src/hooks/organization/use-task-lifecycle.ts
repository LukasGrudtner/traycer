import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import {
  useMutation,
  useQueryClient,
  type Mutation,
} from "@tanstack/react-query";
import { HostRpcError } from "@traycer-clients/shared/host-transport/host-messenger";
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
import { isSilentHostError } from "@/lib/host-error-toast";
import { requestCleanupOfMarkedTask } from "@/lib/worktree/done-worktree-cleanup";
import { createReportIssueContext } from "@/lib/report-issue-context";
import { reportableErrorToast } from "@/lib/reportable-error-toast";
import { TAB_COLORS } from "@/stores/tabs/tab-groups";
import { cancelDoneWorktreeCleanup } from "@/stores/worktree/done-worktree-store";

export type TaskLifecycle = "open" | "done" | "dismissed";
export type TaskCloseIntent = Exclude<TaskLifecycle, "open">;

type LabelOperation = Extract<
  OrganizationAction,
  { readonly kind: "labels" }
>["operations"][number];

interface SetTaskLifecycleVariables {
  readonly taskId: string;
  readonly next: TaskLifecycle;
  /** The host and account it was asked for on, the only ones it may reach. */
  readonly hostId: string | null;
  readonly userId: string | null;
}

/** A change that could not be made, with what the person is told about it. */
class TaskLifecycleFailure extends Error {}

const UNREADABLE_LABELS = "Couldn't read this task's labels. Try again.";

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

/** Whether this is one of the account's own labels that close a task. */
export function isCloseLabel(
  label: LabelDefinition,
  userId: string | null,
): boolean {
  return closeIntentOf(label, userId) !== null;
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

/** Whether the task is closed as done. A dismissed one is not. */
export function isTaskDone(
  view: OrganizationView | undefined,
  userId: string | null,
  taskId: string,
): boolean {
  return taskLifecycleOf(view, userId, taskId) === "done";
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

/** What to say when the change was asked for on another account or host. */
function scopeChangeMessage(
  organization: OrganizationContextValue | null,
  change: SetTaskLifecycleVariables,
): string | null {
  if (organization?.client.getRequestContextUserId() !== change.userId)
    return "Organization account changed. Reopen this control to try again.";
  if (organization.client.getActiveHostId() !== change.hostId)
    return "Organization device changed. Reopen this control to try again.";
  return null;
}

function toastFailure(message: string): void {
  reportableErrorToast(
    message,
    undefined,
    createReportIssueContext({
      title: "Host operation failed",
      message: null,
      code: null,
      source: "Host",
    }),
  );
}

/**
 * Sets a task's state by its labels. Marking done also deletes the worktrees of
 * a task the main chat started, once the change is saved; any other state calls
 * that off and deletes nothing. Resolves `true` once
 * the host accepted the change or there was nothing to change, `false` when it
 * was refused or not attempted. A change that was attempted and failed has been
 * shown to the person once; one that cannot be attempted now fails silently.
 *
 * It takes any task, so it cannot know whether one is still local to this
 * computer or may be edited: the caller checks both.
 */
export function useSetTaskLifecycle(): (
  taskId: string,
  next: TaskLifecycle,
) => Promise<boolean> {
  const organization = useOrganization();
  // The organization of the last render, for a change that waits or reads while
  // the app moves to another host: each host has a client of its own.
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

  /** The organization to change, as long as it is still the one asked for. */
  function organizationFor(
    change: SetTaskLifecycleVariables,
  ): OrganizationContextValue {
    const current = latestOrganization.current;
    const message = scopeChangeMessage(current, change);
    if (current === null || message !== null)
      throw new TaskLifecycleFailure(message ?? UNREADABLE_LABELS);
    return current;
  }

  const { mutateAsync } = useMutation({
    mutationKey: organizationKeys.taskLifecycle(),
    // One at a time, so a second change finds the label the first one created.
    scope: { id: "organization-task-lifecycle" },
    // Resolves the id of the label command still to be saved, if one was sent.
    mutationFn: async (
      change: SetTaskLifecycleVariables,
    ): Promise<string | null> => {
      const { taskId, next, hostId, userId } = change;
      organizationFor(change);
      // A command resolves once the host accepts it, and the view changes only
      // with a later frame. Asking the host lets a change made right after
      // another one see its labels.
      const answer = await readNow(taskId);
      const current = organizationFor(change);

      const view = queryClient.getQueryData<OrganizationView>(
        organizationKeys.view(hostId, userId),
      );
      const catalog = (answer ?? view)?.catalog;
      if (catalog === undefined)
        throw new TaskLifecycleFailure(UNREADABLE_LABELS);
      const fresh = labelsOf(answer, taskId);
      const operations = await labelOperations(
        current,
        { catalog, labels: fresh ?? labelsOf(view, taskId) ?? [] },
        next,
      );
      if (operations.length > 0)
        return current.command({ kind: "labels", taskId, operations });
      // The view can be behind the host, so on its own it doesn't show that
      // there is nothing to remove.
      if (next === "open" && fresh === undefined)
        throw new TaskLifecycleFailure(UNREADABLE_LABELS);
      return null;
    },
    onError: (error, change) => {
      if (error instanceof TaskLifecycleFailure) {
        toastFailure(error.message);
        return;
      }
      // The command shows what the host answered, but not a request that was
      // given up on, nor an account or host that changed while it was out.
      if (error instanceof HostRpcError && !isSilentHostError(error)) return;
      toastFailure(
        scopeChangeMessage(latestOrganization.current, change) ??
          "Couldn't save organization changes.",
      );
    },
  });

  const ready = canChangeLabels(organization);
  const client = organization?.client ?? null;
  const userId = organization?.userId ?? null;
  return useCallback(
    async (taskId, next) => {
      if (
        !ready ||
        client === null ||
        queryClient.isMutating(pendingFor(taskId)) > 0
      )
        return false;
      const hostId = client.getActiveHostId();
      // Before the host answers: nothing may be deleted from here on. Should
      // it refuse the change, the task stays done and keeps its worktrees.
      if (next !== "done") cancelDoneWorktreeCleanup(taskId);
      return mutateAsync({ taskId, next, hostId, userId }).then(
        (commandId) => {
          if (next === "done")
            requestCleanupOfMarkedTask({
              taskId,
              organizationClient: client,
              organizationHostId: hostId,
              userId,
              commandId,
            });
          return true;
        },
        () => false,
      );
    },
    [ready, client, userId, mutateAsync, queryClient],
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
  /** Whether a change of this task is on its way, whichever control sent it. */
  readonly pending: boolean;
  /** Whether this task's labels have arrived. Until then `state` is a guess. */
  readonly loaded: boolean;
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
    pending,
    loaded: labelsOf(organization?.view, taskId) !== undefined,
  };
}
