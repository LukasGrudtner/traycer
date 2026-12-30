/**
 * One account's organization for suites that close and reopen tasks: the context a
 * provider would hand out, over a view held in a real query cache, and a host
 * with state of its own. A command changes the host's state only; the cache
 * changes when a frame, a read or a refresh brings that state over.
 */
import type { ReactNode } from "react";
import { toast } from "sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import type {
  OrganizationAction,
  OrganizationView,
} from "@traycer/protocol/host/organization/contracts";
import type {
  LabelDefinition,
  TaskLabel,
} from "@traycer/protocol/host/organization/schemas";
import {
  OrganizationContext,
  type OrganizationCommandAction,
  type OrganizationContextValue,
} from "@/hooks/organization/organization-context";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import { organizationKeys } from "@/lib/query-keys/organization-query-keys";
import {
  mockLocalHostEntry,
  mockRemoteHostEntry,
} from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import {
  HostRequestAbortedError,
  HostRpcError,
} from "@traycer-clients/shared/host-transport/host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";

export const ACCOUNT_ID = "user-1";
export const REFUSED_MESSAGE = "Couldn't save organization changes.";

export function customLabel(
  labelId: string,
  name: string,
  ownerId: string,
): LabelDefinition {
  return {
    labelId,
    ownerId,
    name,
    color: "#8ab4f8",
    version: "1",
    kind: "custom",
    systemKey: null,
  };
}

export function applied(label: LabelDefinition): TaskLabel {
  return { ...label, assignmentId: `assigned-${label.labelId}` };
}

export interface OrganizationAccountOptions {
  readonly catalog: LabelDefinition[];
  readonly taskLabels: Readonly<Record<string, TaskLabel[]>>;
}

/** A team whose catalog a task of its environment takes its labels from. */
export const TEAM_ID = "team-1";

export interface OrganizationAccount {
  readonly state: {
    supported: boolean;
    hostSupport: boolean | null;
    createsTeamLabels: boolean;
    /** Whether the view has been received. */
    loaded: boolean;
    /** The commands the host was sent, accepted or not. */
    sent: OrganizationAction[];
    /** The task ids whose labels are asked for now, by who asked. */
    registered: Map<string, readonly string[]>;
    /** Which commands the host refuses. */
    refuses: (action: OrganizationAction) => boolean;
    /** Whether the app gives up on a command that is out, saying nothing. */
    aborts: boolean;
    /** What the host waits for before it answers a command. */
    answer: Promise<void>;
    /** What the host waits for before it answers a read. */
    readAnswer: Promise<void>;
    /** Whether the host fails a read of its view. */
    readFails: boolean;
    /**
     * What the host's reads say of the commands it accepted. A read still
     * shows their changes, as the real view overlays unconfirmed work.
     */
    saving: "saved" | "pending" | "failed";
    /** Whether the host answers a read before it has loaded the account. */
    answerUnready: boolean;
    /** The task ids of each read the host was asked for. */
    reads: (readonly string[])[];
  };
  /** The view the client holds. */
  readonly view: () => OrganizationView;
  /** The host's own view, with the commands it accepted. */
  readonly held: () => OrganizationView;
  /** Delivers the host's view to the client, as its next frame does. */
  readonly frame: () => void;
  /** Takes `view` as the host's and delivers it: a change made elsewhere. */
  readonly receive: (view: OrganizationView) => void;
  /** Makes `taskId` a task of `TEAM_ID`'s environment, and delivers that. */
  readonly moveToTeam: (taskId: string) => void;
  /** Gives the host labels for a task that the client's view doesn't show. */
  readonly holdUnseen: (taskId: string, labels: TaskLabel[]) => void;
  /** Signs another account in on the same host. */
  readonly signIn: (userId: string) => void;
  /** Takes the computer the client talks to out of the directory. */
  readonly loseHost: () => void;
  /** Moves the app to another host, which the next render hands out. */
  readonly switchHost: () => void;
  readonly Provider: (props: { readonly children: ReactNode }) => ReactNode;
}

export function createOrganizationAccount(
  options: OrganizationAccountOptions,
): OrganizationAccount {
  let hostView: OrganizationView = {
    catalog: options.catalog,
    groups: { version: "0", groups: [], memberships: [] },
    appearances: [],
    taskLabels: Object.fromEntries(
      Object.entries(options.taskLabels).map(([taskId, labels]) => [
        taskId,
        { labels, removed: [] },
      ]),
    ),
    ready: true,
    authenticationRequired: false,
    pending: [],
    failures: [],
  };
  const state: OrganizationAccount["state"] = {
    supported: true,
    hostSupport: true,
    createsTeamLabels: true,
    loaded: true,
    sent: [],
    registered: new Map(),
    refuses: () => false,
    aborts: false,
    answer: Promise.resolve(),
    readAnswer: Promise.resolve(),
    readFails: false,
    saving: "saved",
    answerUnready: false,
    reads: [],
  };

  let hostGone = false;
  const spine = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    invalidator: { invalidateHostScope: () => undefined },
    findHostById: (hostId) =>
      [mockLocalHostEntry, mockRemoteHostEntry].find(
        (entry) =>
          entry.hostId === hostId &&
          !(hostGone && entry.hostId === mockLocalHostEntry.hostId),
      ) ?? null,
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => "fixture-request",
      handlers: {
        "organization.read": async ({ taskIds }) => {
          state.reads.push(taskIds);
          await state.readAnswer;
          if (state.readFails) throw new Error("The host did not answer.");
          if (state.answerUnready)
            return { ...hostView, catalog: [], taskLabels: {}, ready: false };
          const commandIds = state.sent.map(
            (_action, index) => `command-${index + 1}`,
          );
          return {
            ...hostView,
            // Only the labels of the tasks asked for, as the host answers.
            taskLabels: Object.fromEntries(
              Object.entries(hostView.taskLabels).filter(([taskId]) =>
                taskIds.includes(taskId),
              ),
            ),
            pending:
              state.saving === "pending"
                ? [{ commandIds, scope: "labels", status: "queued" }]
                : hostView.pending,
            failures:
              state.saving === "failed"
                ? [
                    {
                      commandIds,
                      scope: "labels",
                      reason: "conflict",
                      message: "The label changed elsewhere.",
                    },
                  ]
                : hostView.failures,
          };
        },
      },
    }),
  });
  let userId = ACCOUNT_ID;
  function signIn(nextUserId: string): void {
    userId = nextUserId;
    spine.setRequestContext(
      createRequestContextFixture({
        identity: { userId, username: userId, providerHandle: null },
        origin: "renderer",
      }),
    );
  }
  signIn(ACCOUNT_ID);
  let client = spine.createRequesterForHostId(mockLocalHostEntry.hostId);
  const queryClient = new QueryClient();
  /** Where the view of the host and account in use now is held. */
  const viewKey = () => organizationKeys.view(client.getActiveHostId(), userId);
  queryClient.setQueryData<OrganizationView>(viewKey(), hostView);

  function view(): OrganizationView {
    const current = queryClient.getQueryData<OrganizationView>(viewKey());
    if (current === undefined) throw new Error("no organization view");
    return current;
  }

  function frame(): void {
    queryClient.setQueryData<OrganizationView>(viewKey(), hostView);
  }

  function apply(action: OrganizationAction): void {
    const current = hostView;
    if (action.kind === "catalog" && action.command.operation === "create") {
      const { labelId, name, ownerId } = action.command;
      hostView = {
        ...current,
        catalog: [
          ...current.catalog,
          customLabel(labelId, name, ownerId ?? ACCOUNT_ID),
        ],
      };
      return;
    }
    if (action.kind !== "labels") return;
    let labels =
      action.taskId in current.taskLabels
        ? current.taskLabels[action.taskId].labels
        : [];
    for (const operation of action.operations) {
      if (operation.operation === "attach") {
        const definition = current.catalog.find(
          (label) => label.labelId === operation.labelId,
        );
        if (definition === undefined) throw new Error("unknown label");
        labels = [...labels, applied(definition)];
      }
      if (operation.operation === "remove") {
        labels = labels.filter((label) => label.labelId !== operation.labelId);
      }
    }
    hostView = {
      ...current,
      taskLabels: {
        ...current.taskLabels,
        [action.taskId]: {
          ...(current.taskLabels[action.taskId] ?? { removed: [] }),
          labels,
        },
      },
    };
  }

  // Fails as the provider's command does: a refusal is shown before it is
  // thrown, and a change of host or account since then is only thrown.
  async function command(action: OrganizationCommandAction): Promise<string> {
    const sentBy = { client, userId };
    state.sent.push(action);
    const commandId = `command-${state.sent.length}`;
    await state.answer;
    const request = {
      message: REFUSED_MESSAGE,
      requestId: "fixture-request",
      method: "organization.command",
    };
    if (state.aborts)
      throw new HostRequestAbortedError({
        ...request,
        mayHaveDispatched: true,
      });
    if (state.refuses(action)) {
      toast.error(REFUSED_MESSAGE);
      throw new HostRpcError({
        ...request,
        code: "RPC_ERROR",
        fatalDetails: null,
      });
    }
    apply(action);
    if (sentBy.client !== client || sentBy.userId !== userId)
      throw new Error("Organization account changed.");
    return commandId;
  }

  const readView = () =>
    state.loaded
      ? queryClient.getQueryData<OrganizationView>(viewKey())
      : undefined;
  const subscribeView = (listener: () => void) =>
    queryClient.getQueryCache().subscribe(() => listener());

  function Account(props: { readonly children: ReactNode }) {
    const value: OrganizationContextValue = {
      client,
      supported: state.supported,
      hostSupport: state.hostSupport,
      userId,
      createsTeamLabels: state.createsTeamLabels,
      readView,
      subscribeView,
      register: (key, taskIds) => {
        state.registered.set(key, taskIds);
        return () => {
          state.registered.delete(key);
        };
      },
      openDialog: () => undefined,
      command,
      refresh: () => {
        frame();
        return Promise.resolve();
      },
    };
    return (
      <OrganizationContext value={value}>{props.children}</OrganizationContext>
    );
  }

  return {
    state,
    view,
    held: () => hostView,
    frame,
    receive: (next) => {
      hostView = next;
      frame();
    },
    moveToTeam: (taskId) => {
      hostView = {
        ...hostView,
        taskLabels: {
          ...hostView.taskLabels,
          [taskId]: {
            ...(hostView.taskLabels[taskId] ?? { labels: [], removed: [] }),
            catalogOwnerId: TEAM_ID,
          },
        },
      };
      frame();
    },
    holdUnseen: (taskId, labels) => {
      hostView = {
        ...hostView,
        taskLabels: {
          ...hostView.taskLabels,
          [taskId]: { labels, removed: [] },
        },
      };
    },
    signIn,
    loseHost: () => {
      hostGone = true;
    },
    switchHost: () => {
      client = spine.createRequester(mockRemoteHostEntry);
    },
    Provider: (props: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <Account>{props.children}</Account>
      </QueryClientProvider>
    ),
  };
}
