/**
 * The main chats of active projects, watched by the real `MainChatStartHost`,
 * the cards their replies paint and the tasks they start. The projects store,
 * chat session registry, stream client, session stores, reducers and the start
 * operation are the production ones. Only the socket, the host directory and
 * the computer's RPC transport are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import type { HostDirectoryEntry } from "@traycer-clients/shared/host-client/host-directory";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import type { DurableStreamTransport } from "@/lib/host/durable-stream-transport";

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
vi.mock("@/lib/host", async (importOriginal) => ({
  ...(await importOriginal()),
  useHostClient: () => {
    if (globalClient.value === null) {
      throw new Error("test: global client not configured");
    }
    return globalClient.value;
  },
  useAuthService: () => authService,
}));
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
const computerClient = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => computerClient.value,
}));
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "mock-local",
  useDerivedEffectiveHostId: () => "mock-local",
}));
vi.mock("@/hooks/host/use-host-directory-list-query", () => {
  const useHostDirectoryList = () => ({
    data: [{ hostId: "mock-local", label: "Laptop" }],
  });
  return {
    useHostDirectoryList,
    useHostDirectoryListQuery: useHostDirectoryList,
  };
});

import { MainChatStartHost } from "@/components/projects/main-chat-start-host";
import {
  OrganizationContext,
  type OrganizationContextValue,
} from "@/hooks/organization/organization-context";
import { takeAutomaticStartSlot } from "@/lib/projects/automatic-start-limit";
import {
  createError,
  CREATED,
  customLabel,
  fakeComputer,
  resetStartTaskState,
  signIn,
  type CreateResponse,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";
import { persistKey } from "@/lib/persist";
import { organizationViewSource } from "@/__tests__/organization-view-source";
import { inTurn } from "@/lib/projects/project-lock";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { useTabsStore } from "@/stores/tabs/store";
import { ChatTranscriptProvider } from "@/components/chat/chat-transcript-context";
import {
  AssistantSegment,
  type AssistantSegmentProps,
} from "@/components/chat/chat-message-assistant-body";
import {
  ReplyTextSegment,
  TextSegment,
} from "@/components/chat/segments/text-segment";
import { buildChatFindRows } from "@/components/chat/chat-find";
import { PLAIN_FIND_RENDERING } from "@/components/chat/__tests__/chat-find-rendering-fixture";
import {
  __resetEpicParkingForTests,
  isEpicParked,
  syncEpicParkingOpenTabs,
} from "@/lib/epics/epic-parking";
import { spokenParagraphsFromRenderedReply } from "@/lib/speech/spoken-reply-dom";
import { spokenParagraphsFromReplyMarkdown } from "@/markdown/spoken-paragraphs";
import {
  disposeAllChatSessions,
  getChatSessionRegistry,
} from "@/lib/registries/chat-session-registry";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import {
  readTaskStart,
  settleTaskStartFirstMessage,
  type ProjectTaskStartRecord,
} from "@/stores/projects/project-task-starts-store";
import {
  __resetAgentActivityStoreForTests,
  __setHostAgentActivityHealthForTests,
} from "@/stores/agent-activity-store";
import { ChatFindForceStoreProvider } from "@/stores/chats/chat-find-force-store";
import { useSetChatFindForcedOpen } from "@/stores/chats/chat-find-force-store-context";
import { DEFAULT_CHAT_IDLE_TTL_MS } from "@/stores/chats/session-registry";
import type { MessageSegment, ToolSegment } from "@/stores/composer/chat-store";
import { sendTool } from "@/components/chat/__tests__/chat-messages-old-history-helpers";
import { COURIER_PERSON_RECIPIENT } from "@traycer/protocol/host/courier/constants";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useStartTaskTurnsStore } from "@/stores/projects/start-task-turns-store";
import { PARK_HIDDEN_EPIC_AFTER_MS } from "@/stores/replica-memory/retention-profile";
import { makeMessage } from "@/components/chat/__tests__/chat-message-fixtures";
import {
  AGENT,
  COMPLETED,
  HOST_ID,
  OTHER_PERSON,
  PERSON,
  USER_ID,
  droppedFrames,
  endTurn,
  fakeWsStreamClient,
  openEmptyChat,
  resetWires,
  runTurn,
  sendFinishedSnapshot,
  sendStatus,
  startTurn,
  textDelta,
  wireOf,
  type FinishedReply,
  type Sender,
  type Steer,
  type Turn,
  type TurnEnding,
} from "./main-chat-start-fixtures";

const TILE = "start-tile";

interface Chat {
  readonly projectId: string;
  readonly taskId: string;
  readonly chatId: string;
}

const ALPHA: Chat = {
  projectId: "project-a",
  taskId: "task-a",
  chatId: "chat-a",
};
const BETA: Chat = {
  projectId: "project-b",
  taskId: "task-b",
  chatId: "chat-b",
};

function block(title: string): string {
  return [
    "<TRAYCER_START_TASK>",
    `title: ${title}`,
    "",
    `Brief of ${title}.`,
    "</TRAYCER_START_TASK>",
  ].join("\n");
}

const ONE_BLOCK = `Here is the task.\n\n${block("Fix dates")}`;
const REPLY: FinishedReply = {
  blocks: [{ blockId: "text-1", text: ONE_BLOCK }],
  steers: [],
  ending: COMPLETED,
};

function turnOf(chat: Chat, turnId: string, starter: Sender | null): Turn {
  const asks = "do it";
  return { chatId: chat.chatId, taskId: chat.taskId, turnId, starter, asks };
}

function addProject(chat: Chat): void {
  const store = useProjectsStore.getState();
  store.createProject({
    projectId: chat.projectId,
    name: chat.projectId,
    color: "#336699",
    description: "",
    now: 1,
  });
  setMainChat(chat);
}

function setMainChat(chat: Chat): void {
  const taken = useProjectsStore.getState().setProjectMainChat({
    projectId: chat.projectId,
    mainChat: {
      taskId: chat.taskId,
      chatId: chat.chatId,
      hostId: HOST_ID,
      startedAt: 1,
    },
    title: "Main chat",
    now: 2,
  });
  if (!taken) throw new Error("test: main chat not recorded");
}

function session(chat: Chat) {
  return getChatSessionRegistry().peek(chat.taskId, chat.chatId, HOST_ID);
}

function watched(chat: Chat) {
  return useStartTaskTurnsStore.getState().byChatId.get(chat.chatId);
}

function endOf(chat: Chat, turnId: string) {
  return watched(chat)?.turns.get(turnId)?.end;
}

function holdsOf(chat: Chat) {
  return [...(watched(chat)?.outcomes ?? [])].map(([key, outcome]) => [
    key,
    outcome.kind === "hold" ? outcome.reason : outcome.kind,
  ]);
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

let computer: FakeComputer;

/** The organization of the account, over the fake computer's catalog. */
function organizationOf(
  command: OrganizationContextValue["command"],
): OrganizationContextValue {
  return {
    client: computer.client,
    supported: true,
    hostSupport: true,
    userId: USER_ID,
    createsTeamLabels: true,
    ...organizationViewSource(undefined),
    register: () => () => undefined,
    openDialog: () => undefined,
    refresh: () => Promise.resolve(),
    command,
  };
}

function wrapperOfTest() {
  const queryClient: QueryClient = computer.queryClient;
  const organization = organizationOf(async (action) => {
    await computer.organization.command(action);
    return "command";
  });
  return (props: { readonly children: ReactNode }): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <OrganizationContext.Provider value={organization}>
        <ChatFindForceStoreProvider tileInstanceId={TILE}>
          {props.children}
        </ChatFindForceStoreProvider>
      </OrganizationContext.Provider>
    </QueryClientProvider>
  );
}

/** Answers every create a test left held. */
let answerHeld: () => Promise<void> = () => Promise.resolve();

/** Creates that stay unanswered until the test answers them. */
function holdCreates(): () => Promise<void> {
  const held: Array<(response: CreateResponse) => void> = [];
  computer.create = () =>
    new Promise((resolve) => {
      held.push(resolve);
    });
  answerHeld = async () => {
    for (const answer of held.splice(0)) answer(CREATED);
    await settle();
  };
  return answerHeld;
}

/** Lets the start operation and its notifications run. */
async function settle(): Promise<void> {
  await advance(1_000);
}

function mountHost() {
  return render(<MainChatStartHost />, { wrapper: wrapperOfTest() });
}

/** The shell's host beside one transcript's segments. */
function mountWithTranscript(chat: Chat, segments: ReactNode) {
  return render(
    <>
      <MainChatStartHost />
      <ChatTranscriptProvider
        value={{ chatId: chat.chatId, hostId: HOST_ID, payerHostId: HOST_ID }}
      >
        {segments}
      </ChatTranscriptProvider>
    </>,
    { wrapper: wrapperOfTest() },
  );
}

function segment(
  blockId: string,
  markdown: string,
  isStreaming: boolean,
): ReactNode {
  return (
    <ReplyTextSegment
      key={blockId}
      findUnitId={null}
      markdown={markdown}
      isStreaming={isStreaming}
      nextStepActions={null}
      startTaskBlockId={blockId}
    />
  );
}

function mountReply() {
  return mountWithTranscript(ALPHA, segment("text-1", ONE_BLOCK, false));
}

function card(title: string): HTMLElement {
  return screen.getByRole("group", { name: title });
}

function buttonsOf(title: string): Array<[string, boolean]> {
  return within(card(title))
    .getAllByRole<HTMLButtonElement>("button")
    .filter((button) => button.textContent !== "Brief")
    .map((button) => [button.textContent, button.disabled]);
}

const WAITING_FOR_REPLY = "Waiting for the reply to finish.";

function statusOf(title: string): string | null {
  return within(card(title)).getByText(/^(Not started:|Starting:|Waiting for)/)
    .textContent;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetStartTaskState();
  useInitialChatHandoffStore.getState().resetForTests();
  computer = fakeComputer();
  computerClient.value = computer.client;
  useStartTaskTurnsStore.setState({ byChatId: new Map() });
  resetWires();
  vi.spyOn(console, "warn").mockImplementation((message: string) => {
    if (message.includes("dropping frame")) droppedFrames.push(message);
  });
  hostEntry.value = {
    hostId: HOST_ID,
    label: "Laptop",
    kind: "local",
    websocketUrl: "ws://127.0.0.1:1/stream",
    version: "2.0.0",
    transportDialability: "dialable",
  };
  openTransport.fn = () => ({
    wsStreamClient: fakeWsStreamClient(),
    close: () => undefined,
  });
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
  signIn();
  // Parking fails closed until the activity stream of the chat's host answers.
  __setHostAgentActivityHealthForTests(HOST_ID, {
    connectionStatus: "open",
    servedBy: "cloud",
    cloudSyncStatus: "connected",
    stateFrameSeenThisEpoch: true,
  });
});

afterEach(async () => {
  // A start left under way would keep its request's lock into the next test.
  await answerHeld();
  await advance(10 * 60_000);
  answerHeld = () => Promise.resolve();
  cleanup();
  __resetEpicParkingForTests();
  disposeAllChatSessions();
  __resetAgentActivityStoreForTests();
  computer.queryClient.clear();
  computerClient.value = null;
  useInitialChatHandoffStore.getState().resetForTests();
  resetStartTaskState();
  __resetTabNavigationControllerForTesting();
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  useTabsStore.setState(useTabsStore.getInitialState(), true);
  hostEntry.value = null;
  globalClient.value = null;
  openTransport.fn = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  // A frame that fails the wire schema is otherwise dropped in silence.
  expect(droppedFrames).toEqual([]);
});

describe("MainChatStartHost", () => {
  it("holds a main chat with no tab open and watches its turn", () => {
    addProject(ALPHA);
    mountHost();
    const turn = turnOf(ALPHA, "turn-1", PERSON);

    runTurn(turn, REPLY);
    expect(endOf(ALPHA, "turn-1")).toBe("completed");
    sendFinishedSnapshot(turn, REPLY);

    expect(endOf(ALPHA, "turn-1")).toBe("settled");
    expect(holdsOf(ALPHA)).toEqual([]);
  });

  it("still holds a task hidden long enough to park, and starts from its next turn", async () => {
    addProject(ALPHA);
    mountHost();
    const first = session(ALPHA);
    const before = turnOf(ALPHA, "turn-1", PERSON);
    runTurn(before, REPLY);
    sendFinishedSnapshot(before, REPLY);
    await settle();
    expect(computer.creates).toHaveLength(1);

    act(() => syncEpicParkingOpenTabs(new Set([ALPHA.taskId])));
    await advance(PARK_HIDDEN_EPIC_AFTER_MS);

    expect(isEpicParked(ALPHA.taskId)).toBe(true);
    expect(session(ALPHA)).not.toBeNull();
    expect(session(ALPHA)).not.toBe(first);
    expect(endOf(ALPHA, "turn-1")).toBe("settled");

    const after = turnOf(ALPHA, "turn-2", PERSON);
    runTurn(after, REPLY);
    sendFinishedSnapshot(after, REPLY);
    await settle();
    expect(endOf(ALPHA, "turn-2")).toBe("settled");
    expect(computer.creates).toHaveLength(2);
  });

  it("keeps a turn running when its parked task is opened again", async () => {
    addProject(ALPHA);
    mountHost();
    act(() => syncEpicParkingOpenTabs(new Set([ALPHA.taskId])));
    await advance(PARK_HIDDEN_EPIC_AFTER_MS);
    expect(isEpicParked(ALPHA.taskId)).toBe(true);
    const parked = session(ALPHA);
    const turn = turnOf(ALPHA, "turn-1", PERSON);
    openEmptyChat(turn);
    startTurn(turn);
    textDelta(turn, REPLY.blocks[0]);

    act(() => syncEpicParkingOpenTabs(new Set()));

    expect(isEpicParked(ALPHA.taskId)).toBe(false);
    expect(session(ALPHA)).toBe(parked);
    endTurn(turn, COMPLETED);
    sendFinishedSnapshot(turn, REPLY);
    await settle();
    expect(computer.creates).toHaveLength(1);
  });

  it("releases an archived project's chat and drops its unfinished turn", async () => {
    addProject(ALPHA);
    mountHost();
    const turn = turnOf(ALPHA, "turn-1", PERSON);
    // Completed, but with no snapshot yet: the reply has no final id.
    runTurn(turn, REPLY);
    const stream = wireOf(ALPHA.chatId);
    expect(endOf(ALPHA, "turn-1")).toBe("completed");

    act(() => {
      useProjectsStore.getState().setProjectArchived({
        projectId: ALPHA.projectId,
        archived: true,
        now: 3,
      });
    });

    expect(endOf(ALPHA, "turn-1")).toBe("dropped");
    await advance(DEFAULT_CHAT_IDLE_TTL_MS);
    expect(session(ALPHA)).toBeNull();
    expect(stream.closed).toBe(true);
  });

  it("moves the lease when the main chat is replaced", async () => {
    addProject(ALPHA);
    mountHost();
    const turn = turnOf(ALPHA, "turn-1", PERSON);
    runTurn(turn, REPLY);
    const stream = wireOf(ALPHA.chatId);
    const next: Chat = { ...ALPHA, taskId: "task-a2", chatId: "chat-a2" };

    act(() => setMainChat(next));

    expect(endOf(ALPHA, "turn-1")).toBe("dropped");
    expect(session(next)).not.toBeNull();
    await advance(DEFAULT_CHAT_IDLE_TTL_MS);
    expect(session(ALPHA)).toBeNull();
    expect(stream.closed).toBe(true);
    expect(session(next)).not.toBeNull();
  });

  it("records each active project's turns under its own chat", () => {
    addProject(ALPHA);
    addProject(BETA);
    mountHost();
    const alpha = turnOf(ALPHA, "turn-a", PERSON);
    const beta = turnOf(BETA, "turn-b", AGENT);

    runTurn(alpha, REPLY);
    runTurn(beta, REPLY);
    sendFinishedSnapshot(alpha, REPLY);
    sendFinishedSnapshot(beta, REPLY);

    expect([...(watched(ALPHA)?.turns.keys() ?? [])]).toEqual(["turn-a"]);
    expect([...(watched(BETA)?.turns.keys() ?? [])]).toEqual(["turn-b"]);
    expect(holdsOf(ALPHA)).toEqual([]);
    expect(holdsOf(BETA)).toEqual([["turn-b:0", "from_agent"]]);
  });
});

describe("what a finished reply's card says", () => {
  beforeEach(() => addProject(ALPHA));

  function finish(turn: Turn, reply: FinishedReply): void {
    runTurn(turn, reply);
    sendFinishedSnapshot(turn, reply);
  }

  const NOT_FROM_PERSON = "this reply was not to a message from you.";
  const FROM_AGENT =
    "the main chat asked for this after a task reported back, not after a message from you.";
  const CUT = "the reply was stopped or cut off.";
  const REPORT_JOINED = "a task's report arrived during this reply.";

  function steer(sender: Sender): ReadonlyArray<Steer> {
    return [{ messageId: "m-steer", sender }];
  }

  it("is disabled until the snapshot after the turn, then starting", async () => {
    holdCreates();
    mountReply();
    const turn = turnOf(ALPHA, "turn-1", PERSON);
    runTurn(turn, REPLY);

    expect(statusOf("Fix dates")).toBe(WAITING_FOR_REPLY);
    expect(buttonsOf("Fix dates")).toEqual([
      ["Dismiss", true],
      ["Start now", true],
    ]);

    sendFinishedSnapshot(turn, REPLY);
    await settle();
    expect(statusOf("Fix dates")).toBe("Starting: creating the worktree");
    expect(within(card("Fix dates")).queryByText("Start now")).toBeNull();
  });

  it.each<{
    readonly when: string;
    readonly starter: Sender | null;
    readonly steers: ReadonlyArray<Steer>;
    readonly reason: string;
  }>([
    {
      when: "an agent's message started the turn",
      starter: AGENT,
      steers: [],
      reason: FROM_AGENT,
    },
    {
      when: "an agent's message was steered into the person's turn",
      starter: PERSON,
      steers: steer(AGENT),
      reason: REPORT_JOINED,
    },
    {
      when: "another person's message was steered into the person's turn",
      starter: PERSON,
      steers: steer(OTHER_PERSON),
      reason: NOT_FROM_PERSON,
    },
    {
      when: "a person's message was steered into an agent's turn",
      starter: AGENT,
      steers: steer(PERSON),
      reason: FROM_AGENT,
    },
    {
      when: "another person's message started the turn",
      starter: OTHER_PERSON,
      steers: [],
      reason: NOT_FROM_PERSON,
    },
    {
      when: "the host started the turn with no user row",
      starter: null,
      steers: [],
      reason: NOT_FROM_PERSON,
    },
  ])("waits when $when", async ({ starter, steers, reason }) => {
    mountReply();

    finish(turnOf(ALPHA, "turn-1", starter), { ...REPLY, steers });
    await settle();
    expect(computer.creates).toEqual([]);

    expect(statusOf("Fix dates")).toBe(`Not started: ${reason}`);
    expect(buttonsOf("Fix dates")).toEqual([
      ["Dismiss", false],
      ["Start now", false],
    ]);
  });

  it("takes no request from a block quoted in an agent's message", async () => {
    mountReply();
    const turn = { ...turnOf(ALPHA, "turn-1", AGENT), asks: ONE_BLOCK };

    finish(turn, { ...REPLY, blocks: [{ blockId: "text-1", text: "Noted." }] });
    await settle();

    expect(computer.creates).toEqual([]);
    expect(holdsOf(ALPHA)).toEqual([]);
  });

  it("still starts when the person steered their own turn", async () => {
    mountReply();

    finish(turnOf(ALPHA, "turn-1", PERSON), {
      ...REPLY,
      steers: steer(PERSON),
    });
    await settle();

    expect(computer.creates).toHaveLength(1);
  });

  it("waits when the project's automatic start is off", async () => {
    useProjectsStore.getState().setProjectStartTasksAutomatically({
      projectId: ALPHA.projectId,
      startTasksAutomatically: false,
      now: 3,
    });
    mountReply();

    finish(turnOf(ALPHA, "turn-1", PERSON), REPLY);
    await settle();

    expect(computer.creates).toEqual([]);
    expect(statusOf("Fix dates")).toBe(
      "Not started: automatic start is off for this project.",
    );
  });

  it.each<{ readonly how: string; readonly ending: TurnEnding }>([
    { how: "stopped", ending: { type: "turn.stopped", metadata: null } },
    {
      how: "interrupted",
      ending: { type: "turn.interrupted", metadata: null },
    },
    {
      how: "completed but truncated",
      ending: { type: "turn.completed", metadata: { reason: "max_tokens" } },
    },
  ])("waits when the reply was $how", async ({ ending }) => {
    mountReply();

    finish(turnOf(ALPHA, "turn-1", PERSON), { ...REPLY, ending });
    await settle();
    expect(computer.creates).toEqual([]);

    expect(statusOf("Fix dates")).toBe(`Not started: ${CUT}`);
  });

  it("names the computer when the connection dropped during the reply", () => {
    mountReply();
    const turn = turnOf(ALPHA, "turn-1", PERSON);
    openEmptyChat(turn);
    startTurn(turn);
    textDelta(turn, REPLY.blocks[0]);

    sendStatus(ALPHA.chatId, "reconnecting");
    sendStatus(ALPHA.chatId, "open");
    endTurn(turn, COMPLETED);
    sendFinishedSnapshot(turn, REPLY);

    expect(statusOf("Fix dates")).toBe(
      "Not started: the connection to Laptop dropped while the main chat was replying.",
    );
  });

  it("says the app was closed for a reply it never saw being written", async () => {
    mountReply();
    sendStatus(ALPHA.chatId, "open");

    sendFinishedSnapshot(turnOf(ALPHA, "turn-1", PERSON), REPLY);
    await settle();
    expect(computer.creates).toEqual([]);

    expect(statusOf("Fix dates")).toBe(
      "Not started: Traycer Dev was closed when the main chat asked for this.",
    );
  });

  it("numbers two blocks in two text segments the same way as the watcher", () => {
    const blocks = [
      { blockId: "text-1", text: block("First") },
      { blockId: "text-2", text: block("Second") },
    ];
    mountWithTranscript(
      ALPHA,
      blocks.map((entry) => segment(entry.blockId, entry.text, false)),
    );

    finish(turnOf(ALPHA, "turn-1", AGENT), { ...REPLY, blocks });

    expect(holdsOf(ALPHA)).toEqual([
      ["turn-1:0", "from_agent"],
      ["turn-1:1", "from_agent"],
    ]);
    expect(statusOf("First")).toBe(`Not started: ${FROM_AGENT}`);
    expect(statusOf("Second")).toBe(`Not started: ${FROM_AGENT}`);
  });

  it("asks for nothing from a block in a subagent's text", () => {
    const blocks = [
      { blockId: "text-sub", text: ONE_BLOCK, parentBlockId: "subagent-1" },
      { blockId: "text-1", text: "Done." },
    ];
    mountWithTranscript(
      ALPHA,
      <AssistantSegment {...assistantSegmentProps("text-sub", "subagent-1")} />,
    );

    finish(turnOf(ALPHA, "turn-1", AGENT), { ...REPLY, blocks });

    expect(endOf(ALPHA, "turn-1")).toBe("settled");
    expect(holdsOf(ALPHA)).toEqual([]);
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByText(/title: Fix dates/)).toBeDefined();
  });

  it("asks for nothing from a block inside a code fence", () => {
    const fenced = `\`\`\`\n${block("Fenced")}\n\`\`\``;
    mountWithTranscript(ALPHA, segment("text-1", fenced, false));

    finish(turnOf(ALPHA, "turn-1", AGENT), {
      ...REPLY,
      blocks: [{ blockId: "text-1", text: fenced }],
    });

    expect(endOf(ALPHA, "turn-1")).toBe("settled");
    expect(holdsOf(ALPHA)).toEqual([]);
    expect(screen.queryByRole("group")).toBeNull();
  });
});

/** A text segment as the turn's row draws it; `parentId` marks a subagent's. */
function assistantSegmentProps(
  id: string,
  parentId: string | undefined,
): AssistantSegmentProps {
  const text: MessageSegment = {
    id,
    kind: "text",
    markdown: ONE_BLOCK,
    isStreaming: false,
    ...(parentId === undefined ? {} : { parentId }),
  };
  return {
    id: text.id,
    segment: text,
    backgroundToolBlockIds: new Set(),
    nextStepActions: null,
    interviewDeliveryRetry: null,
    harnessId: null,
    turnId: null,
    settledNotice: null,
    settledNoticeFindUnitId: null,
    backgroundCard: null,
  };
}

describe("how a start block is painted", () => {
  beforeEach(() => addProject(ALPHA));

  it("is a card in the agent's own text as the turn's row draws it", () => {
    mountWithTranscript(
      ALPHA,
      <AssistantSegment {...assistantSegmentProps("text-1", undefined)} />,
    );
    const turn = turnOf(ALPHA, "turn-1", AGENT);
    runTurn(turn, REPLY);
    sendFinishedSnapshot(turn, REPLY);

    expect(statusOf("Fix dates")).toContain("a task reported back");
  });

  it("shows a block being written by its title, with no buttons or raw tag", () => {
    const written = ONE_BLOCK.slice(0, ONE_BLOCK.indexOf("of Fix"));
    const view = mountWithTranscript(ALPHA, segment("text-1", written, true));

    expect(card("Fix dates").textContent).toBe(
      "Fix datesThe main chat is still writing this.",
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(view.container.textContent).not.toContain("TRAYCER");
  });

  it("is ordinary text in a chat that is no project's main chat", () => {
    const view = mountWithTranscript(BETA, segment("text-1", ONE_BLOCK, false));

    expect(screen.queryByRole("group")).toBeNull();
    expect(view.container.textContent).toContain("title: Fix dates");
  });

  it("is ordinary text in a main chat's text that is not the agent's reply", () => {
    const view = mountWithTranscript(
      ALPHA,
      <TextSegment
        findUnitId={null}
        markdown={ONE_BLOCK}
        isStreaming={false}
        nextStepActions={null}
      />,
    );

    expect(screen.queryByRole("group")).toBeNull();
    expect(view.container.textContent).toContain("title: Fix dates");
  });

  it("is read aloud by its title alone", () => {
    const view = mountReply();
    const turn = turnOf(ALPHA, "turn-1", AGENT);
    runTurn(turn, REPLY);
    sendFinishedSnapshot(turn, REPLY);

    expect(spokenParagraphsFromRenderedReply(view.container)).toEqual([
      "Here is the task.",
      "Fix dates",
    ]);
    // The read-aloud button reads the markdown instead of the DOM.
    expect(
      spokenParagraphsFromReplyMarkdown([ONE_BLOCK], () => null, true),
    ).toEqual(["Here is the task.", "Fix dates"]);
  });

  it("opens its brief for the key chat find matches it with", () => {
    const [row] = buildChatFindRows(
      [
        {
          ...makeMessage(1, "assistant"),
          segments: [
            {
              id: "text-1",
              kind: "text",
              markdown: ONE_BLOCK,
              isStreaming: false,
            },
          ],
        },
      ],
      TILE,
      new Set(),
      { ...PLAIN_FIND_RENDERING, mainChat: true },
    );
    const [key] = row.units[0].owningChain;
    let force: () => void = () => {
      throw new Error("test: no find store");
    };
    function Find(): null {
      const setForcedOpen = useSetChatFindForcedOpen();
      force = () => setForcedOpen(key, true);
      return null;
    }
    mountWithTranscript(
      ALPHA,
      <>
        {segment("text-1", ONE_BLOCK, false)}
        <Find />
      </>,
    );
    sendStatus(ALPHA.chatId, "open");
    expect(screen.queryByText("Brief of Fix dates.")).toBeNull();

    act(() => force());

    expect(screen.getByText("Brief of Fix dates.")).toBeDefined();
  });
});

const HOUR_LIMIT =
  "Not started: this chat already started 6 tasks in the last hour.";
const APP_CLOSED =
  "Not started: Traycer Dev was closed when the main chat asked for this.";
/** The one-block reply of `turn-1`. */
const REQUEST_ID = "chat-a:reply:turn-1:0";

/** A message to the person as the turn's row draws it in the Detailed view. */
function sentSegmentProps(
  overrides: Partial<ToolSegment>,
): AssistantSegmentProps {
  const send: ToolSegment = {
    ...sendTool("send-1", ""),
    agentMessageSend: {
      receiverAgentId: COURIER_PERSON_RECIPIENT,
      message: ONE_BLOCK,
      responseId: null,
      expectReply: false,
    },
    ...overrides,
  };
  return {
    ...assistantSegmentProps(send.id, undefined),
    id: send.id,
    segment: send,
  };
}

describe("a start block in a message sent to the person", () => {
  beforeEach(() => addProject(ALPHA));

  function mountSend(chat: Chat, overrides: Partial<ToolSegment>) {
    return mountWithTranscript(
      chat,
      <AssistantSegment {...sentSegmentProps(overrides)} />,
    );
  }

  it("starts the task, and its card says so", async () => {
    mountSend(ALPHA, {});
    const turn = turnOf(ALPHA, "turn-1", PERSON);
    const reply: FinishedReply = {
      ...REPLY,
      blocks: [{ blockId: "text-1", text: "Working on it." }],
      sends: [{ blockId: "send-1", message: ONE_BLOCK }],
    };

    runTurn(turn, reply);
    sendFinishedSnapshot(turn, reply);
    await settle();

    expect(computer.creates).toHaveLength(1);
    expect(card("Fix dates").textContent).not.toContain(WAITING_FOR_REPLY);
    expect(
      within(card("Fix dates")).getByRole("button", { name: "Open task" }),
    ).toBeDefined();
  });

  it("opens its brief for the key chat find matches it with", () => {
    const props = sentSegmentProps({});
    const [row] = buildChatFindRows(
      [{ ...makeMessage(1, "assistant"), segments: [props.segment] }],
      TILE,
      new Set(),
      { ...PLAIN_FIND_RENDERING, mainChat: true },
    );
    const [key] = row.units[0].owningChain;
    let force: () => void = () => {
      throw new Error("test: no find store");
    };
    function Find(): null {
      const setForcedOpen = useSetChatFindForcedOpen();
      force = () => setForcedOpen(key, true);
      return null;
    }
    mountWithTranscript(
      ALPHA,
      <>
        <AssistantSegment {...props} />
        <Find />
      </>,
    );
    sendStatus(ALPHA.chatId, "open");
    expect(screen.queryByText("Brief of Fix dates.")).toBeNull();

    act(() => force());

    expect(screen.getByText("Brief of Fix dates.")).toBeDefined();
  });

  it.each<{
    readonly when: string;
    readonly chat: Chat;
    readonly overrides: Partial<ToolSegment>;
  }>([
    { when: "in a chat that is no main chat", chat: BETA, overrides: {} },
    {
      when: "for a send that failed",
      chat: ALPHA,
      overrides: { status: "errored", error: "not reachable" },
    },
    {
      when: "for a refused send with no error text",
      chat: ALPHA,
      overrides: { status: "errored", error: null },
    },
    {
      when: "for a send under a subagent",
      chat: ALPHA,
      overrides: { parentId: "subagent-1" },
    },
  ])("keeps the plain text $when", ({ chat, overrides }) => {
    mountSend(chat, overrides);

    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByTestId("person-message-text").textContent).toContain(
      "title: Fix dates",
    );
  });
});

function replyOf(titles: ReadonlyArray<string>): FinishedReply {
  return {
    ...REPLY,
    blocks: [{ blockId: "text-1", text: titles.map(block).join("\n\n") }],
  };
}

function mountCards(reply: FinishedReply) {
  return mountWithTranscript(
    ALPHA,
    segment("text-1", reply.blocks[0].text, false),
  );
}

/** A whole turn, up to the start calls it leads to. */
async function complete(turn: Turn, reply: FinishedReply): Promise<void> {
  runTurn(turn, reply);
  sendFinishedSnapshot(turn, reply);
  await settle();
}

/** The app started again: nothing remembered but what is stored. */
async function reload(turn: Turn, reply: FinishedReply): Promise<void> {
  cleanup();
  disposeAllChatSessions();
  useStartTaskTurnsStore.setState({ byChatId: new Map() });
  resetWires();
  mountCards(reply);
  sendStatus(turn.chatId, "open");
  sendFinishedSnapshot(turn, reply);
  await settle();
}

async function press(title: string, name: string): Promise<void> {
  fireEvent.click(within(card(title)).getByRole("button", { name }));
  await settle();
}

function createdChatIds(): Array<string | undefined> {
  return computer.creates.map((create) => create.chat?.chatId);
}

function startedChatId(requestId: string): string {
  const start = readTaskStart(requestId)?.start;
  if (start?.status !== "started") throw new Error("test: not started");
  return start.chatId;
}

function recordKeys(): string[] {
  return Object.keys(window.localStorage).filter((key) =>
    key.startsWith(persistKey("project-task-starts:")),
  );
}

/** Another window's write, which this one has not been told of. */
function storeRecord(requestId: string, record: ProjectTaskStartRecord): void {
  window.localStorage.setItem(
    `${persistKey("project-task-starts:")}${requestId}`,
    JSON.stringify(record),
  );
}

function recordOf(
  start: ProjectTaskStartRecord["start"],
  createSentAt: number | null,
): ProjectTaskStartRecord {
  return { start, createSentAt, branchByPath: {}, updatedAt: Date.now() };
}

async function takeSlots(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await takeAutomaticStartSlot({
      chatId: ALPHA.chatId,
      requestId: `earlier-${index}`,
    });
  }
}

describe("tasks started from a main chat with no tab open", () => {
  beforeEach(() => addProject(ALPHA));

  const TWO = replyOf(["First", "Second"]);
  const turn = turnOf(ALPHA, "turn-1", PERSON);
  const FIRST = "chat-a:reply:turn-1:0";
  const SECOND = "chat-a:reply:turn-1:1";

  it("starts one task per block, and no more after the app starts again", async () => {
    mountHost();
    await complete(turn, TWO);

    expect(computer.creates).toHaveLength(2);
    expect(new Set(createdChatIds())).toEqual(
      new Set([startedChatId(FIRST), startedChatId(SECOND)]),
    );
    expect(startedChatId(FIRST)).not.toBe(startedChatId(SECOND));

    await reload(turn, TWO);
    for (const title of ["First", "Second"]) {
      expect(within(card(title)).getByText("Started.")).toBeDefined();
    }
    expect(computer.creates).toHaveLength(2);

    for (const key of recordKeys()) window.localStorage.removeItem(key);
    await reload(turn, TWO);
    expect(statusOf("First")).toBe(APP_CLOSED);
    expect(statusOf("Second")).toBe(APP_CLOSED);
    expect(computer.creates).toHaveLength(2);
  });

  it("makes one create per block with two hosts mounted", async () => {
    mountHost();
    mountHost();

    await complete(turn, TWO);

    expect(computer.creates).toHaveLength(2);
    expect(new Set(createdChatIds()).size).toBe(2);
  });

  it("makes no second create when another window sees the turn mid-start", async () => {
    const answer = holdCreates();
    mountHost();
    await complete(turn, TWO);
    expect(computer.creates).toHaveLength(2);

    cleanup();
    disposeAllChatSessions();
    useStartTaskTurnsStore.setState({ byChatId: new Map() });
    resetWires();
    mountHost();
    await complete(turn, TWO);

    expect(computer.creates).toHaveLength(2);
    await answer();
  });
});

describe("the hour's limit on automatic starts", () => {
  beforeEach(() => addProject(ALPHA));

  const TITLES = ["One", "Two", "Three", "Four", "Five", "Six", "Seven"];
  const SEVEN = replyOf(TITLES);

  it("starts six of seven blocks and leaves the seventh waiting", async () => {
    mountCards(SEVEN);

    await complete(turnOf(ALPHA, "turn-1", PERSON), SEVEN);

    expect(computer.creates).toHaveLength(6);
    expect(statusOf("Seven")).toBe(HOUR_LIMIT);
    expect(readTaskStart("chat-a:reply:turn-1:6")).toBeNull();
  });

  it("counts what was stored before the app started", async () => {
    await takeSlots(6);
    mountReply();

    await complete(turnOf(ALPHA, "turn-1", PERSON), REPLY);

    expect(computer.creates).toEqual([]);
    expect(statusOf("Fix dates")).toBe(HOUR_LIMIT);
  });

  it("counts a start that failed before anything was created", async () => {
    // Unanswered, so nothing may be made by itself.
    computer.contextsFail = true;
    mountCards(SEVEN);

    await complete(turnOf(ALPHA, "turn-1", PERSON), SEVEN);

    expect(computer.creates).toEqual([]);
    expect(within(card("Six")).getByText(/^Could not start\./)).toBeDefined();
    expect(statusOf("Seven")).toBe(HOUR_LIMIT);
  });

  it("does not count Start now", async () => {
    await takeSlots(5);
    mountReply();
    await complete(turnOf(ALPHA, "turn-1", AGENT), REPLY);
    await press("Fix dates", "Start now");
    expect(computer.creates).toHaveLength(1);

    await complete(turnOf(ALPHA, "turn-2", PERSON), REPLY);

    expect(computer.creates).toHaveLength(2);
  });
});

describe("what a card's buttons do", () => {
  beforeEach(() => addProject(ALPHA));

  const agentTurn = turnOf(ALPHA, "turn-1", AGENT);

  async function mountWaiting(): Promise<void> {
    mountReply();
    await complete(agentTurn, REPLY);
  }

  it("creates once for two clicks on Start now", async () => {
    const answer = holdCreates();
    await mountWaiting();
    const button = within(card("Fix dates")).getByRole("button", {
      name: "Start now",
    });

    fireEvent.click(button);
    fireEvent.click(button);
    await settle();
    await answer();

    expect(computer.creates).toHaveLength(1);
    expect(within(card("Fix dates")).getByText("Started.")).toBeDefined();
  });

  it("offers only Try again after a failure, which creates the task", async () => {
    computer.create = () => Promise.reject(createError("No room left."));
    await mountWaiting();
    await press("Fix dates", "Start now");
    expect(
      within(card("Fix dates")).getByText(
        "Could not start. The task could not be created.",
      ),
    ).toBeDefined();
    expect(buttonsOf("Fix dates")).toEqual([["Try again", false]]);

    computer.create = () => Promise.resolve(CREATED);
    await press("Fix dates", "Try again");

    expect(computer.creates).toHaveLength(2);
    expect(buttonsOf("Fix dates")).toEqual([["Open task", false]]);
  });

  it("disables Try again while its call is under way", async () => {
    computer.catalog = [customLabel("label-bug", "bug")];
    const release: Array<() => void> = [];
    let mode: "refuse" | "hold" | "accept" = "refuse";
    const organization = organizationOf(() => {
      if (mode === "refuse") {
        return Promise.reject(new Error("The computer refused."));
      }
      if (mode === "accept") return Promise.resolve("command");
      return new Promise((resolve) => {
        release.push(() => resolve("command"));
      });
    });
    const reply: FinishedReply = {
      ...REPLY,
      blocks: [
        {
          blockId: "text-1",
          text: block("Fix dates").replace("\n\n", "\nlabels: bug\n\n"),
        },
      ],
    };
    render(
      <OrganizationContext.Provider value={organization}>
        <MainChatStartHost />
        <ChatTranscriptProvider
          value={{
            chatId: ALPHA.chatId,
            hostId: HOST_ID,
            payerHostId: HOST_ID,
          }}
        >
          {segment("text-1", reply.blocks[0].text, false)}
        </ChatTranscriptProvider>
      </OrganizationContext.Provider>,
      { wrapper: wrapperOfTest() },
    );
    await complete(turnOf(ALPHA, "turn-1", PERSON), reply);
    expect(
      within(card("Fix dates")).getByText(/^Could not add the labels/),
    ).toBeDefined();

    mode = "hold";
    await press("Fix dates", "Try again");

    const tryAgain = within(card("Fix dates")).getByRole<HTMLButtonElement>(
      "button",
      { name: /Try again/ },
    );
    expect(tryAgain.disabled).toBe(true);
    fireEvent.click(tryAgain);
    await settle();
    expect(release).toHaveLength(1);
    mode = "accept";
    act(() => release[0]());
    await settle();
  });

  it("dismisses a waiting request without creating it, also after a reload", async () => {
    await mountWaiting();

    await press("Fix dates", "Dismiss");

    expect(within(card("Fix dates")).getByText("Dismissed.")).toBeDefined();
    expect(within(card("Fix dates")).queryByRole("button")).toBeNull();
    await reload(agentTurn, REPLY);
    expect(within(card("Fix dates")).getByText("Dismissed.")).toBeDefined();
    expect(computer.creates).toEqual([]);
  });

  it("shows the task as started when Dismiss finds that it exists", async () => {
    await mountWaiting();
    storeRecord(
      REQUEST_ID,
      recordOf({ status: "failed", reason: "No answer." }, Date.now()),
    );
    computer.task = "exists";

    await press("Fix dates", "Dismiss");

    expect(within(card("Fix dates")).getByText("Started.")).toBeDefined();
    expect(computer.creates).toEqual([]);
  });

  it.each<{
    readonly left: ProjectTaskStartRecord["start"];
    readonly task: FakeComputer["task"];
    readonly shows: string;
  }>([
    { left: { status: "starting" }, task: "exists", shows: "Started." },
    {
      left: { status: "starting" },
      task: "confirmed-absent",
      shows: "Could not start. Traycer closed while this task was starting.",
    },
    {
      left: { status: "failed", reason: "No answer." },
      task: "exists",
      shows: "Started.",
    },
  ])(
    "looks for the task of a record left $left.status when the computer says $task",
    async ({ left, task, shows }) => {
      storeRecord(REQUEST_ID, recordOf(left, Date.now()));
      computer.task = task;
      mountReply();
      sendStatus(ALPHA.chatId, "open");

      sendFinishedSnapshot(agentTurn, REPLY);
      // A task that is not there is asked about for a while.
      await advance(10 * 60_000);

      expect(within(card("Fix dates")).getByText(shows)).toBeDefined();
      expect(computer.creates).toEqual([]);
    },
  );

  it("looks again for a record still starting once no window holds it", async () => {
    storeRecord(REQUEST_ID, recordOf({ status: "starting" }, null));
    let letGo: () => void = () => undefined;
    const otherWindow = inTurn(
      `traycer:project-task-start:${REQUEST_ID}`,
      () =>
        new Promise<void>((resolve) => {
          letGo = resolve;
        }),
    );
    mountReply();
    sendStatus(ALPHA.chatId, "open");
    sendFinishedSnapshot(agentTurn, REPLY);
    await settle();
    expect(statusOf("Fix dates")).toBe("Starting: creating the worktree");

    // It closes without having written how the start ended.
    await act(async () => {
      letGo();
      await otherWindow;
    });
    await advance(60_000);

    expect(
      within(card("Fix dates")).getByText(
        "Could not start. Traycer closed while this task was starting.",
      ),
    ).toBeDefined();
    expect(computer.creates).toEqual([]);
  });

  it.each([
    {
      firstMessage: "withdrawn" as const,
      shows: "The message was not sent. It is waiting in that task's composer.",
      buttons: [["Open task", false]],
    },
    {
      firstMessage: "taskGone" as const,
      shows: "The task was deleted.",
      buttons: [],
    },
  ])(
    "says what became of a $firstMessage first message",
    async ({ firstMessage, shows, buttons }) => {
      await mountWaiting();
      await press("Fix dates", "Start now");

      act(() => settleTaskStartFirstMessage(REQUEST_ID, firstMessage));

      expect(within(card("Fix dates")).getByText(shows)).toBeDefined();
      expect(
        within(card("Fix dates"))
          .queryAllByRole<HTMLButtonElement>("button")
          .filter((button) => button.textContent !== "Brief")
          .map((button) => [button.textContent, button.disabled]),
      ).toEqual(buttons);
    },
  );

  it("opens the started task's chat", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const rootRoute = createRootRoute({
      component: () => (
        <>
          <MainChatStartHost />
          <ChatTranscriptProvider
            value={{
              chatId: ALPHA.chatId,
              hostId: HOST_ID,
              payerHostId: HOST_ID,
            }}
          >
            {segment("text-1", ONE_BLOCK, false)}
          </ChatTranscriptProvider>
        </>
      ),
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren(
        ["/", "/epics/$epicId", "/epics/$epicId/$tabId"].map((path) =>
          createRoute({ getParentRoute: () => rootRoute, path }),
        ),
      ),
      history,
    });
    render(<RouterProvider router={router} />, { wrapper: wrapperOfTest() });
    await settle();
    await complete(turnOf(ALPHA, "turn-1", PERSON), REPLY);
    const start = readTaskStart(REQUEST_ID)?.start;
    if (start?.status !== "started") throw new Error("test: not started");

    await press("Fix dates", "Open task");

    expect(history.location.pathname).toContain(`/epics/${start.taskId}`);
    expect(history.location.search).toContain(start.chatId);
  });
});
