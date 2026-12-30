/**
 * A chat session can be held for a task that has no open tab, through the same
 * hook and registry the chat tiles use. What such a holder must handle itself is
 * parking: it disposes a held session and nothing acquires a new one.
 *
 * Only the socket, the host directory and the host client are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import type { HostDirectoryEntry } from "@traycer-clients/shared/host-client/host-directory";
import type { IStreamSession } from "@traycer-clients/shared/host-transport/i-stream-session";
import type { IHostStreamClient } from "@traycer-clients/shared/host-transport/host-stream-client";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import type { HostStreamRpcRegistry } from "@traycer/protocol/host/registry";
import type { DurableStreamTransport } from "@/lib/host/durable-stream-transport";

const HOST_ID = "lease-without-tab-host";
const EPIC_ID = "lease-without-tab-epic";
const CHAT_ID = "lease-without-tab-chat";
const HOUR_MS = 60 * 60 * 1_000;

const hostEntry = vi.hoisted((): { value: HostDirectoryEntry | null } => ({
  value: null,
}));
vi.mock("@/hooks/host/use-host-directory-entry", () => ({
  useHostDirectoryEntry: () => hostEntry.value,
}));

const globalClient = vi.hoisted(
  (): { value: HostClient<HostRpcRegistry> | null } => ({ value: null }),
);
const authService = vi.hoisted(() => ({
  revalidateCurrentContext: () => Promise.resolve({ kind: "valid" as const }),
}));
vi.mock("@/lib/host", () => ({
  useHostClient: () => {
    if (globalClient.value === null) {
      throw new Error("test: global client not configured");
    }
    return globalClient.value;
  },
  useAuthService: () => authService,
}));

const transports = vi.hoisted(() => ({ opened: 0, closed: 0 }));
// Referentially stable, like the production opener the acquire effect depends on.
const openTransport = vi.hoisted(
  (): { fn: ((hostId: string) => DurableStreamTransport) | null } => ({
    fn: null,
  }),
);
const stableOpenTransport = vi.hoisted(() => (hostId: string) => {
  if (openTransport.fn === null) {
    throw new Error("test: transport not configured");
  }
  return openTransport.fn(hostId);
});
vi.mock("@/lib/host/use-durable-stream-transport", () => ({
  useDurableStreamTransportFactory: () => stableOpenTransport,
}));

import {
  disposeAllChatSessions,
  getChatSessionRegistry,
  useChatSessionHandleForContainer,
} from "@/lib/registries/chat-session-registry";
import {
  __resetEpicParkingForTests,
  isEpicParked,
  syncEpicParkingOpenTabs,
  useEpicParked,
} from "@/lib/epics/epic-parking";
import { getOpenEpicRegistry } from "@/lib/registries/epic-session-registry";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { PARK_HIDDEN_EPIC_AFTER_MS } from "@/stores/replica-memory/retention-profile";
import { DEFAULT_CHAT_IDLE_TTL_MS } from "@/stores/chats/session-registry";
import {
  __resetAgentActivityStoreForTests,
  __setHostAgentActivityHealthForTests,
} from "@/stores/agent-activity-store";

function fakeStreamSession(): IStreamSession {
  return {
    sendClientFrame: () => undefined,
    onServerFrame: () => undefined,
    onStatusChange: () => undefined,
    getNegotiatedSchemaVersion: () => null,
    requestReconnect: () => undefined,
    hasSentOpenRequest: () => true,
    close: () => undefined,
  };
}

function fakeWsStreamClient(): IHostStreamClient<HostStreamRpcRegistry> {
  return {
    subscribe: () => fakeStreamSession(),
    subscribeWithParamsProvider: () => fakeStreamSession(),
    close: () => undefined,
    isClosed: () => false,
    notifyBearerRotated: () => undefined,
    notifyCloudVerdictChanged: () => undefined,
    reconnectAll: () => undefined,
    isReady: () => true,
    getMethodSupport: () => "unknown",
    subscribeMethodSupport: () => () => undefined,
    getMethodSchemaVersion: () => null,
    subscribeAvailabilityRecovered: () => () => undefined,
    getClosedReason: () => null,
    onClosed: () => () => undefined,
    instanceId: "fake-stream-client",
  };
}

function wrapper(props: { readonly children: ReactNode }): ReactNode {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  );
}

function holdChat() {
  return renderHook(
    () => useChatSessionHandleForContainer(EPIC_ID, CHAT_ID, HOST_ID, true),
    { wrapper },
  );
}

function heldSession() {
  return getChatSessionRegistry().peek(EPIC_ID, CHAT_ID, HOST_ID);
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  transports.opened = 0;
  transports.closed = 0;
  hostEntry.value = {
    hostId: HOST_ID,
    label: "This Mac",
    kind: "local",
    websocketUrl: "ws://127.0.0.1:1/stream",
    version: "2.0.0",
    transportDialability: "dialable",
  };
  openTransport.fn = () => {
    transports.opened += 1;
    return {
      wsStreamClient: fakeWsStreamClient(),
      close: () => {
        transports.closed += 1;
      },
    };
  };
  const client = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    invalidator: { invalidateHostScope: () => undefined },
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => "req-1",
      handlers: {},
    }),
  });
  client.setRequestContext(
    createRequestContextFixture({ origin: "renderer", bearerToken: "tok-1" }),
  );
  globalClient.value = client;
  useAuthStore.setState({
    status: "signed-in",
    profile: {
      userId: "lease-user",
      userName: "lease-user",
      email: "lease-user@example.com",
    },
  });
  // Parking fails closed until the activity stream of the chat's host answers.
  __setHostAgentActivityHealthForTests(HOST_ID, {
    connectionStatus: "open",
    servedBy: "cloud",
    cloudSyncStatus: "connected",
    stateFrameSeenThisEpoch: true,
  });
});

afterEach(() => {
  cleanup();
  __resetEpicParkingForTests();
  disposeAllChatSessions();
  __resetAgentActivityStoreForTests();
  useAuthStore.setState({ profile: null, status: "signed-out" });
  hostEntry.value = null;
  globalClient.value = null;
  openTransport.fn = null;
  vi.useRealTimers();
});

describe("holding a chat session of a task with no open tab", () => {
  it("keeps one stream open for hours, and the usual idle TTL applies once released", async () => {
    const holder = holdChat();
    const handle = holder.result.current;
    expect(handle).not.toBeNull();

    await advance(6 * HOUR_MS);

    expect(heldSession()).toBe(handle);
    expect(transports).toEqual({ opened: 1, closed: 0 });
    // No tab and no task session came with the lease.
    expect(useEpicCanvasStore.getState().openTabOrder).toEqual([]);
    expect(getOpenEpicRegistry().size()).toBe(0);
    // The byte budget evicts released sessions only.
    expect(getChatSessionRegistry().evictOldestEligibleForByteBudget()).toBe(
      false,
    );
    expect(heldSession()).toBe(handle);

    holder.unmount();
    await advance(DEFAULT_CHAT_IDLE_TTL_MS - 1);
    expect(transports.closed).toBe(0);
    await advance(1);
    expect(heldSession()).toBeNull();
    expect(transports.closed).toBe(1);
  });

  it("loses the session when a hidden tab of its task parks, and does not acquire another", async () => {
    const holder = holdChat();

    syncEpicParkingOpenTabs(new Set([EPIC_ID]));
    await advance(PARK_HIDDEN_EPIC_AFTER_MS);

    expect(isEpicParked(EPIC_ID)).toBe(true);
    expect(heldSession()).toBeNull();
    expect(transports).toEqual({ opened: 1, closed: 1 });
    // The holder still has the disposed handle.
    expect(holder.result.current).not.toBeNull();
  });

  it("gets a new session when the holder remounts on the parked edge", async () => {
    function Lease(): null {
      useChatSessionHandleForContainer(EPIC_ID, CHAT_ID, HOST_ID, true);
      return null;
    }
    function Holder(): ReactNode {
      return <Lease key={useEpicParked(EPIC_ID) ? "parked" : "awake"} />;
    }
    render(<Holder />, { wrapper });

    act(() => syncEpicParkingOpenTabs(new Set([EPIC_ID])));
    await advance(PARK_HIDDEN_EPIC_AFTER_MS);
    const replacement = heldSession();
    await advance(HOUR_MS);

    expect(isEpicParked(EPIC_ID)).toBe(true);
    expect(replacement).not.toBeNull();
    expect(heldSession()).toBe(replacement);
    expect(transports).toEqual({ opened: 2, closed: 1 });
  });
});
