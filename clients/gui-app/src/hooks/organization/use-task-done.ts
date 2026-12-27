import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  OrganizationAction,
  OrganizationView,
} from "@traycer/protocol/host/organization/contracts";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import { useCloseTaskTabs } from "@/components/layout/dialogs/use-close-tab-flow";
import {
  useOrganization,
  type OrganizationContextValue,
} from "@/hooks/organization/organization-context";
import { useHostMutation } from "@/hooks/host/use-host-query";
import { useHostSupportsMethod } from "@/hooks/host/use-host-supports-method";
import { useIsMutatingOf } from "@/hooks/use-mutation-state-of";
import { useRegisteredEpicLocalHome } from "@/lib/epic-selectors";
import { requestCleanupOfMarkedTask } from "@/lib/worktree/done-worktree-cleanup";
import { organizationKeys } from "@/lib/query-keys/organization-query-keys";
import { TAB_COLORS } from "@/stores/tabs/tab-groups";
import { cancelDoneWorktreeCleanup } from "@/stores/worktree/done-worktree-store";

type LabelOperation = Extract<
  OrganizationAction,
  { readonly kind: "labels" }
>["operations"][number];

const DONE_LABEL_NAME = "Done";
const DONE_LABEL_COLOR = TAB_COLORS[4].value;

/** The account's own "Done" label. Someone else's on a shared task is theirs. */
export function isDoneLabel(
  label: LabelDefinition,
  userId: string | null,
): boolean {
  return (
    label.kind === "custom" &&
    label.ownerId === userId &&
    label.name.trim().toLocaleLowerCase() ===
      DONE_LABEL_NAME.toLocaleLowerCase()
  );
}

/** The labels that make the task done, none while its labels are not loaded. */
function doneLabelsOf(
  view: OrganizationView | undefined,
  userId: string | null,
  taskId: string,
) {
  const labels = view?.taskLabels[taskId]?.labels ?? [];
  return labels.filter((label) => isDoneLabel(label, userId));
}

export function isTaskDone(
  view: OrganizationView | undefined,
  userId: string | null,
  taskId: string,
): boolean {
  return doneLabelsOf(view, userId, taskId).length > 0;
}

async function attachDoneLabel(
  organization: OrganizationContextValue,
  view: OrganizationView,
  taskId: string,
  afterCreate: () => Promise<void>,
): Promise<string> {
  const existing = view.catalog.find((label) =>
    isDoneLabel(label, organization.userId),
  );
  const labelId = existing?.labelId ?? crypto.randomUUID();
  if (existing === undefined) {
    await organization.command({
      kind: "catalog",
      command: {
        operation: "create",
        labelId,
        name: DONE_LABEL_NAME,
        color: DONE_LABEL_COLOR,
      },
    });
    await afterCreate();
  }
  return organization.command({
    kind: "labels",
    taskId,
    operations: [{ operation: "attach", labelId }],
  });
}

async function removeDoneLabels(
  organization: OrganizationContextValue,
  view: OrganizationView,
  taskId: string,
): Promise<void> {
  const operations = doneLabelsOf(view, organization.userId, taskId).map(
    (label): LabelOperation => ({
      operation: "remove",
      ownerId: label.ownerId,
      labelId: label.labelId,
    }),
  );
  if (operations.length === 0) return;
  await organization.command({ kind: "labels", taskId, operations });
}

export interface TaskDone {
  readonly done: boolean;
  /**
   * False where this task cannot be marked at all: no organization, a host
   * without it, or a task still local to this computer.
   */
  readonly markable: boolean;
  /** Whether it can be changed right now. */
  readonly canChange: boolean;
  /**
   * Resolves `true` once the host has accepted the change, `false` when it was
   * refused or not attempted. Marking done also closes the task's tabs and,
   * for a task the main chat started, deletes its worktrees once the change is
   * saved.
   */
  readonly setDone: (done: boolean) => Promise<boolean>;
}

export function useTaskDone(taskId: string): TaskDone {
  const organization = useOrganization();
  const localHome = useRegisteredEpicLocalHome(taskId);
  const closeTaskTabs = useCloseTaskTabs();
  const queryClient = useQueryClient();
  const mutationKey = organizationKeys.taskDone(taskId);
  const pending = useIsMutatingOf({ mutationKey }) > 0;
  const canRead = useHostSupportsMethod(
    organization?.client.getActiveHostId() ?? null,
    "organization.read",
  );
  const { mutateAsync: readOrganization } = useHostMutation({
    client: organization?.client ?? null,
    method: "organization.read",
    mapVariables: (request: { taskIds: string[] }) => request,
    options: { mutationKey: organizationKeys.catalogRead() },
  });
  const { mutateAsync } = useMutation({
    mutationKey,
    // One at a time, so a second mark finds the label the first one created.
    scope: { id: "organization-task-done" },
    mutationFn: async (done: boolean) => {
      if (organization === null) {
        throw new Error("Task labels are not loaded.");
      }
      const { client, userId } = organization;
      const hostId = client.getActiveHostId();
      const saving = {
        taskId,
        organizationClient: client,
        organizationHostId: hostId,
        userId,
      };
      const viewKey = organizationKeys.view(hostId, userId);
      // The view as of now: the render that offered this may be long gone.
      const view = queryClient.getQueryData<OrganizationView>(viewKey);
      if (view === undefined) throw new Error("Task labels are not loaded.");
      if (!done) {
        await removeDoneLabels(organization, view, taskId);
        return null;
      }
      const commandId = await attachDoneLabel(
        organization,
        view,
        taskId,
        async () => {
          // A command resolves once the host accepts it, and the cached catalog
          // changes only with a later frame. Read it now, so that the next mark
          // finds this label. A failed read leaves this mark to go on.
          if (!canRead) return;
          const latest = await readOrganization({ taskIds: [] }).catch(
            () => null,
          );
          if (
            latest === null ||
            client.getActiveHostId() !== hostId ||
            client.getRequestContextUserId() !== userId
          )
            return;
          queryClient.setQueryData<OrganizationView>(viewKey, (current) =>
            current === undefined
              ? current
              : { ...current, catalog: latest.catalog },
          );
        },
      );
      return { ...saving, commandId };
    },
  });

  const markable =
    organization !== null && organization.hostSupport !== false && !localHome;
  const canChange =
    markable &&
    organization.supported &&
    organization.view?.ready === true &&
    !pending;

  const setDone = useCallback(
    async (done: boolean) => {
      if (!canChange) return false;
      if (
        queryClient.isMutating({
          mutationKey: organizationKeys.taskDone(taskId),
        }) > 0
      )
        return false;
      // Before the host answers: nothing may be deleted from here on. Should
      // it refuse the change, the task stays done and keeps its worktrees.
      if (!done) cancelDoneWorktreeCleanup(taskId);
      try {
        const marked = await mutateAsync(done);
        if (marked !== null) requestCleanupOfMarkedTask(marked);
      } catch {
        // `organization.command` has already said what went wrong.
        return false;
      }
      if (done) closeTaskTabs(taskId);
      return true;
    },
    [canChange, closeTaskTabs, mutateAsync, queryClient, taskId],
  );

  return {
    done: isTaskDone(organization?.view, organization?.userId ?? null, taskId),
    markable,
    canChange,
    setDone,
  };
}
