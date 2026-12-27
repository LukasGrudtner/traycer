/**
 * One account's organization for suites that mark tasks done: the context a
 * provider would hand out, over a view held in a real query cache, and a host
 * with state of its own. A command changes the host's state only; the cache
 * changes when a frame, a read or a refresh brings that state over.
 */
import type { ReactNode } from "react";
import {
  QueryClient,
  QueryClientProvider,
  queryOptions,
  skipToken,
  useQuery,
} from "@tanstack/react-query";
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
  type OrganizationContextValue,
} from "@/hooks/organization/organization-context";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import { organizationKeys } from "@/lib/query-keys/organization-query-keys";
import { mockLocalHostEntry } from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import { recordNegotiatedHostMethods } from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";

export const ACCOUNT_ID = "user-1";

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

export interface OrganizationAccount {
  readonly state: {
    supported: boolean;
    hostSupport: boolean | null;
    /** Whether the view has been received. */
    loaded: boolean;
    /** The commands the host was sent, accepted or not. */
    sent: OrganizationAction[];
    /** The task ids whose labels are asked for now, by who asked. */
    registered: Map<string, readonly string[]>;
    /** Which commands the host refuses. */
    refuses: (action: OrganizationAction) => boolean;
    /** What the host waits for before it answers a command. */
    answer: Promise<void>;
    /** Whether the host fails a read of its view. */
    readFails: boolean;
    /**
     * What the host's reads say of the commands it accepted. A read still
     * shows their changes, as a real view overlays unconfirmed work.
     */
    saving: "saved" | "pending" | "failed";
  };
  /** The view the client holds. */
  readonly view: () => OrganizationView;
  /** The host's own view, with the commands it accepted. */
  readonly held: () => OrganizationView;
  /** Delivers the host's view to the client, as its next frame does. */
  readonly frame: () => void;
  /** Takes `view` as the host's and delivers it: a change made elsewhere. */
  readonly receive: (view: OrganizationView) => void;
  /** Signs the client's requests in as another account. */
  readonly signIn: (userId: string) => void;
  /** Takes the computer the client talks to out of the directory. */
  readonly loseHost: () => void;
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
    loaded: true,
    sent: [],
    registered: new Map(),
    refuses: () => false,
    answer: Promise.resolve(),
    readFails: false,
    saving: "saved",
  };

  let hostGone = false;
  const spine = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    invalidator: { invalidateHostScope: () => undefined },
    findHostById: (hostId) =>
      !hostGone && hostId === mockLocalHostEntry.hostId
        ? mockLocalHostEntry
        : null,
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => "fixture-request",
      handlers: {
        "organization.read": () => {
          if (state.readFails) throw new Error("The host did not answer.");
          const commandIds = state.sent.map(
            (_action, index) => `command-${index + 1}`,
          );
          return {
            ...hostView,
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
  function signIn(userId: string): void {
    spine.setRequestContext(
      createRequestContextFixture({
        identity: { userId, username: userId, providerHandle: null },
        origin: "renderer",
      }),
    );
  }
  signIn(ACCOUNT_ID);
  recordNegotiatedHostMethods(mockLocalHostEntry.hostId, [
    "organization.command",
    "organization.read",
  ]);
  const client = spine.createRequesterForHostId(mockLocalHostEntry.hostId);
  const queryClient = new QueryClient();
  const viewKey = organizationKeys.view(client.getActiveHostId(), ACCOUNT_ID);
  queryClient.setQueryData<OrganizationView>(viewKey, hostView);

  // Read by the components, written by `frame` and by the hook: nothing
  // fetches it.
  const viewQuery = queryOptions<OrganizationView>({
    queryKey: viewKey,
    queryFn: skipToken,
  });
  function view(): OrganizationView {
    const current = queryClient.getQueryData<OrganizationView>(viewKey);
    if (current === undefined) throw new Error("no organization view");
    return current;
  }

  function frame(): void {
    queryClient.setQueryData<OrganizationView>(viewKey, hostView);
  }

  function apply(action: OrganizationAction): void {
    const current = hostView;
    if (action.kind === "catalog" && action.command.operation === "create") {
      const { labelId, name } = action.command;
      hostView = {
        ...current,
        catalog: [...current.catalog, customLabel(labelId, name, ACCOUNT_ID)],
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
        [action.taskId]: { labels, removed: [] },
      },
    };
  }

  async function command(action: OrganizationAction): Promise<string> {
    state.sent.push(action);
    const commandId = `command-${state.sent.length}`;
    await state.answer;
    if (state.refuses(action)) throw new Error("The host refused that change.");
    apply(action);
    return commandId;
  }

  function Account(props: { readonly children: ReactNode }) {
    const { data } = useQuery(viewQuery);
    const value: OrganizationContextValue = {
      client,
      supported: state.supported,
      hostSupport: state.hostSupport,
      userId: ACCOUNT_ID,
      view: state.loaded ? data : undefined,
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
    signIn,
    loseHost: () => {
      hostGone = true;
    },
    receive: (next) => {
      hostView = next;
      frame();
    },
    Provider: (props: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <Account>{props.children}</Account>
      </QueryClientProvider>
    ),
  };
}
