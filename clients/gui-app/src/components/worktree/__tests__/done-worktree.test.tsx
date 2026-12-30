/**
 * Marking a task done, through the real label hook, cleanup flow, stores,
 * dialog and Done fold. Stood in: the computers' answers, the delete stream and
 * the reads of which computers can be reached.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import type { HostDirectoryEntry } from "@traycer-clients/shared/host-client/host-directory";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import type { WorktreeDeleteBatchStreamCallbacks } from "@traycer-clients/shared/host-transport/worktree-delete-batch-stream-client";
import {
  FakeStreamClient,
  type FakeStreamSession,
} from "@traycer-clients/shared/host-transport/__testing__/fake-stream-client";
import {
  recordNegotiatedHostManifest,
  resetNegotiatedManifests,
} from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import type { OrganizationView } from "@traycer/protocol/host/organization/contracts";
import type { WorktreeBusyHolder } from "@traycer/protocol/framework/worktree-busy-holders";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import type { WorktreeHostEntryV16 } from "@traycer/protocol/host/worktree-schemas";
import { ProjectTasksTab } from "@/components/projects/project-tasks-tab";
import { DoneWorktreeHost } from "@/components/worktree/done-worktree-host";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";
import { useSetTaskLifecycle } from "@/hooks/organization/use-task-lifecycle";
import type { DurableStreamTransport } from "@/lib/host/durable-stream-transport";
import { HostRuntimeTestProvider } from "@/lib/host/__tests__/host-runtime-test-provider";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { Project } from "@/lib/projects/project-model";
import {
  OTHER_TASK_ID,
  submoduleFixture,
  TASK_ID,
  taskOwner,
  worktreeFixture,
} from "@/lib/worktree/__tests__/done-worktree-fixtures";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useDoneWorktreeStore } from "@/stores/worktree/done-worktree-store";

const boundary = vi.hoisted(() => ({
  hostIds: [] as readonly string[],
  clients: new Map<string, object>(),
  computers: new Map<string, { folder: string; gitmodules: boolean }>(),
  openStreamTransport: null as null | ((hostId: string) => object),
  /** The hosts a delete stream was opened to. */
  openedHosts: [] as string[],
  commands: [] as Array<{
    readonly source: string;
    readonly epicId: string | undefined;
    readonly targets: ReadonlyArray<{
      readonly worktreePath: string;
      readonly stopOwners: boolean;
    }>;
  }>,
  removed: null as null | ((paths: ReadonlyArray<string>) => void),
  /** What the delete stream reports for its targets. */
  deletion: "removed" as "removed" | "failed" | "dropped",
  directory: [] as Array<{
    readonly hostId: string;
    readonly label: string;
    readonly kind: "local" | "remote";
  }>,
}));

// Only the computers' clients are stood in. Where a host runtime is mounted,
// the rest of its binding stays real.
vi.mock("@/lib/host", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/host")>();
  return {
    ...original,
    useHostBinding: () => ({
      ...original.useHostBinding(),
      hostClient: {
        createRequesterForHostId: (hostId: string) =>
          boundary.clients.get(hostId) ?? null,
      },
    }),
  };
});
vi.mock("@/hooks/host/use-connectable-host-ids", () => ({
  useConnectableHostIds: () => ({
    hostIds: boundary.hostIds,
    resolved: true,
  }),
}));
vi.mock("@/hooks/host/use-host-directory-list-query", () => {
  const read = () => ({ data: boundary.directory, isLoading: false });
  return { useHostDirectoryList: read, useHostDirectoryListQuery: read };
});
vi.mock("@/lib/host/use-worktree-delete-stream-transport", () => ({
  useWorktreeDeleteStreamTransportFactory: () => () =>
    boundary.openStreamTransport,
}));
vi.mock(
  "@traycer-clients/shared/host-transport/worktree-delete-batch-stream-client",
  () => ({
    WorktreeDeleteBatchStreamClient: class {
      constructor(options: {
        readonly source: string;
        readonly epicId: string | undefined;
        readonly targets: ReadonlyArray<{
          readonly worktreePath: string;
          readonly stopOwners: boolean;
        }>;
        readonly callbacks: WorktreeDeleteBatchStreamCallbacks;
        readonly wsStreamClient: { readonly hostId: string };
      }) {
        boundary.openedHosts.push(options.wsStreamClient.hostId);
        const { source, epicId, callbacks } = options;
        const targets = options.targets.map((target) => ({
          worktreePath: target.worktreePath,
          stopOwners: target.stopOwners,
        }));
        boundary.commands.push({ source, epicId, targets });
        queueMicrotask(() => {
          const report = (status: "open" | "closed") =>
            callbacks.onConnectionStatus({
              status,
              reason: null,
              retryCause: null,
              continuity: null,
              startSent: true,
            });
          report("open");
          if (boundary.deletion === "dropped") {
            report("closed");
            return;
          }
          if (boundary.deletion === "failed") {
            for (const target of targets) {
              callbacks.onTargetFailed(target.worktreePath, "It is locked.", {
                holders: undefined,
                code: undefined,
                errorTail: undefined,
              });
            }
          } else {
            boundary.removed?.(targets.map((target) => target.worktreePath));
          }
          for (const target of targets) {
            callbacks.onTargetComplete(
              target.worktreePath,
              true,
              undefined,
              undefined,
            );
          }
          callbacks.onCommandComplete({
            requestedCount: targets.length,
            deletedCount: targets.length,
            failedCount: 0,
          });
        });
      }
      close(): void {}
    },
  }),
);
vi.mock(
  "@/hooks/epic/use-epic-get-task-contexts-query",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/hooks/epic/use-epic-get-task-contexts-query")
    >()),
    useEpicGetTaskContexts: () => ({
      tasksById: new Map(),
      resolutionsById: new Map(),
      localHomedTaskIds: new Set(),
    }),
  }),
);
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => Promise.resolve(),
  useRouter: () => ({ state: { location: { pathname: "/" } } }),
  useRouterState: () => "/",
}));
vi.mock("@/components/epics/use-history-open-item", () => ({
  useHistoryOpenItem: () => () => undefined,
}));
vi.mock("@/providers/windows-bridge-context", () => ({
  useWindowsBridge: () => null,
}));

interface FakeTerminal {
  readonly scope: "epic" | "independent";
  readonly folder: string;
  /** `null` when idle, absent where the host does not say. */
  readonly activeProcessName: string | null | undefined;
}

/** One computer's worktrees and how it answers about them. */
interface FakeComputer {
  entries: WorktreeHostEntryV16[];
  /** What the cached reads still say, `null` where they are up to date. */
  stale: WorktreeHostEntryV16[] | null;
  /** The reads it got, by what was asked. */
  readonly reads: Array<"listing" | "proof">;
  files: readonly string[];
  /** Paths of gitlink rows among the changed files. */
  gitlinks: readonly string[];
  /** Parents of the submodule sections. */
  submodules: readonly string[];
  fingerprint: string;
  /** Whether the answers with and without submodules have one digest. */
  oneFingerprint: boolean;
  filesFail: boolean;
  holders: WorktreeBusyHolder[];
  holdersFail: boolean;
  terminals: readonly FakeTerminal[];
  terminalsFail: boolean;
  /** Whether the folder holds a `.gitmodules`. */
  gitmodules: boolean;
  /**
   * How the live listing of the folder's root answers: in full, pruned as
   * unreadable, cut short, by closing, or never.
   */
  folder: "listed" | "pruned" | "truncated" | "closed" | "silent";
  /** The answer with submodules lists nothing, as after a failed status. */
  nestedEmpty: boolean;
  /** Paths a forced read leaves out of its answer. */
  omitted: readonly string[];
  /** What the plain listing waits for before it answers. */
  listingAnswer: Promise<void>;
  /** How many forced reads answer the row as not yet resolved. */
  unresolvedProofs: number;
  /** What a forced read waits for before it answers. */
  proofAnswer: Promise<void>;
}

/** What a current host negotiates, with what a test replaces. */
function negotiate(
  hostId: string,
  versions: { readonly changedFiles: number; readonly terminalList: number },
): void {
  recordNegotiatedHostManifest(hostId, {
    "worktree.listAllForHost": { major: 1, minor: 7 },
    "worktree.listHolders": { major: 1, minor: 1 },
    "git.listChangedFiles": { major: 1, minor: versions.changedFiles },
    "terminal.list": { major: 2, minor: versions.terminalList },
  });
}

function computer(hostId: string): FakeComputer {
  const host: FakeComputer = {
    entries: [],
    stale: null,
    reads: [],
    files: [],
    gitlinks: [],
    submodules: [],
    fingerprint: "1",
    oneFingerprint: false,
    filesFail: false,
    holders: [],
    holdersFail: false,
    terminals: [],
    terminalsFail: false,
    gitmodules: false,
    folder: "listed",
    nestedEmpty: false,
    omitted: [],
    listingAnswer: Promise.resolve(),
    unresolvedProofs: 0,
    proofAnswer: Promise.resolve(),
  };
  negotiate(hostId, { changedFiles: 1, terminalList: 3 });
  const file = (path: string, gitlink: boolean) => ({
    path,
    previousPath: null,
    status: "modified" as const,
    stage: "unstaged" as const,
    isBinary: false,
    insertions: 1,
    deletions: 0,
    sizeBytes: 1,
    stagedOid: null,
    worktreeOid: null,
    gitlink: gitlink
      ? {
          kind: "normal" as const,
          recordedPinSha: "a",
          submoduleHeadSha: "a",
          diverged: false,
          commitChanged: false,
          modifiedContent: false,
          untrackedContent: false,
        }
      : null,
  });
  const entry: HostDirectoryEntry = {
    hostId,
    label: hostId,
    kind: "remote",
    websocketUrl: `wss://${hostId}.traycer.invalid/rpc`,
    version: "0.0.0-mock",
    transportDialability: "dialable",
  };
  const spine = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    invalidator: { invalidateHostScope: () => undefined },
    findHostById: (id) => (id === hostId ? entry : null),
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => "fixture-request",
      handlers: {
        "worktree.listAllForHost": async (params) => {
          const cached = host.stale ?? host.entries;
          if (!params.includeActivity) {
            host.reads.push("listing");
            await host.listingAnswer;
            return { worktrees: cached, nextCursor: null };
          }
          const paths = params.activityPaths;
          if (paths === null) throw new Error("no walk is expected");
          host.reads.push("proof");
          await host.proofAnswer;
          const resolved = host.unresolvedProofs === 0;
          if (!resolved) host.unresolvedProofs -= 1;
          // Only a forced read looks at the disk again.
          return {
            worktrees: (params.forceRefresh ? host.entries : cached)
              .filter(
                (row) =>
                  paths.includes(row.worktreePath) &&
                  !host.omitted.includes(row.worktreePath),
              )
              .map((row) => (resolved ? row : { ...row, resolvedAt: null })),
            nextCursor: null,
          };
        },
        "git.listChangedFiles": (params) => {
          if (host.filesFail) throw new Error("git failed");
          // The fake is asked at the latest version, which has the flag.
          const nested =
            "includeSubmodules" in params && params.includeSubmodules;
          return {
            runningDir: params.runningDir,
            headSha: "head",
            branch: "feat/x",
            files:
              nested && host.nestedEmpty
                ? []
                : [
                    ...host.files.map((path) => file(path, false)),
                    ...host.gitlinks.map((path) => file(path, true)),
                  ],
            fingerprint:
              nested && !host.oneFingerprint
                ? `nested-${host.fingerprint}`
                : `plain-${host.fingerprint}`,
            repoMode: "normal",
            repoState: { kind: "clean" },
            submodules: (nested ? host.submodules : []).map((parentPath) => ({
              repoRoot: `${params.runningDir}/${parentPath}`,
              parentPath,
              branch: "main",
              repoState: { kind: "clean" },
              files: [],
              pointer: {
                kind: "normal",
                recordedPinSha: "a",
                submoduleHeadSha: "a",
                diverged: false,
                commitChanged: false,
                modifiedContent: false,
                untrackedContent: false,
              },
              availability: { state: "ok" },
            })),
          };
        },
        "worktree.listHolders": () => {
          if (host.holdersFail) throw new Error("no holders");
          return { holders: host.holders };
        },
        "terminal.list": (params) => {
          if (host.terminalsFail) throw new Error("no terminals");
          return {
            homeCwd: null,
            sessions: host.terminals
              .filter((terminal) => terminal.scope === params.scope.kind)
              .map((terminal, index) => ({
                sessionId: `${terminal.scope}-${index}`,
                scope: params.scope,
                sessionKind: "terminal",
                cwd: "/home",
                currentCwd: terminal.folder,
                shellCommand: "zsh",
                shellArgs: [],
                cols: 80,
                rows: 24,
                status: "running",
                exitCode: null,
                createdAt: 1,
                title: null,
                lifecycleOwner: "registry",
                ...(terminal.activeProcessName === undefined
                  ? {}
                  : { activeProcessName: terminal.activeProcessName }),
              })),
          };
        },
      },
    }),
  });
  spine.setRequestContext(
    createRequestContextFixture({
      identity: {
        userId: ACCOUNT_ID,
        username: ACCOUNT_ID,
        providerHandle: null,
      },
      origin: "renderer",
    }),
  );
  boundary.clients.set(hostId, spine.createRequester(entry));
  boundary.computers.set(hostId, host);
  return host;
}

/** Answers a subscription to the file list the way `hostId` would. */
class RootListingStreamClient extends FakeStreamClient {
  constructor(readonly hostId: string) {
    super(true);
  }

  override subscribe(method: string, params: unknown): FakeStreamSession {
    const session = super.subscribe(method, params);
    const computer = boundary.computers.get(this.hostId);
    if (method !== "workspace.subscribeFileList" || computer === undefined) {
      return session;
    }
    // The handlers are set once `subscribe` has returned.
    queueMicrotask(() => {
      if (computer.folder === "silent") return;
      if (computer.folder === "closed") {
        session.emitFatalWithCode("INTERNAL", "the listing stopped");
        return;
      }
      if (computer.folder === "pruned") {
        session.emit(
          {
            kind: "pruned",
            directoryPaths: [""],
            reason: "error",
            hasBinaryPayload: false,
          },
          null,
        );
        return;
      }
      const names = [".git", ...(computer.gitmodules ? [".gitmodules"] : [])];
      session.emit(
        {
          kind: "listing",
          directoryPath: "",
          entries: names.map((name) => ({
            path: name,
            name,
            kind: "file",
            ignored: false,
          })),
          truncated: computer.folder === "truncated",
          hasBinaryPayload: false,
        },
        null,
      );
    });
    return session;
  }
}

/** A transport to `hostId` with nothing dialled: only the listing answers. */
function fakeTransport(hostId: string): DurableStreamTransport {
  return {
    wsStreamClient: new RootListingStreamClient(hostId),
    close: () => undefined,
  };
}

const DONE = customLabel("done-label", "Done", ACCOUNT_ID);
const PATH = "/wt/feature";

let host: FakeComputer;
let account: OrganizationAccount;

function addComputer(hostId: string, label: string): FakeComputer {
  const added = computer(hostId);
  boundary.hostIds = [...boundary.hostIds, hostId];
  boundary.directory = [
    ...boundary.directory,
    { hostId, label, kind: "remote" },
  ];
  return added;
}

/** Files the task, and another one, in a project. */
function file(input: {
  readonly startedByMainChat: boolean;
  readonly mainChatHostId: string | null;
}) {
  const project = projectFixture({
    tasks: [
      {
        taskId: TASK_ID,
        title: "Fix login",
        addedAt: 2,
        startedByMainChat: input.startedByMainChat,
      },
      {
        taskId: OTHER_TASK_ID,
        title: "Add search",
        addedAt: 1,
        startedByMainChat: false,
      },
    ],
    mainChat:
      input.mainChatHostId === null
        ? null
        : {
            taskId: "main",
            chatId: "chat-main",
            hostId: input.mainChatHostId,
            startedAt: 1,
          },
  });
  useProjectsStore.setState({ projects: [project] });
  return project;
}

function MarkButtons(): ReactNode {
  const setTaskLifecycle = useSetTaskLifecycle();
  return (
    <>
      <button
        type="button"
        onClick={() => void setTaskLifecycle(TASK_ID, "done")}
      >
        Mark as done
      </button>
      <button
        type="button"
        onClick={() => void setTaskLifecycle(TASK_ID, "open")}
      >
        Mark as not done
      </button>
      <button
        type="button"
        onClick={() => void setTaskLifecycle(TASK_ID, "dismissed")}
      >
        Dismiss task
      </button>
    </>
  );
}

function renderApp(children: ReactNode): void {
  render(
    <account.Provider>
      {children}
      <DoneWorktreeHost />
    </account.Provider>,
  );
}

/** Lets everything that is due within `ms` happen. */
async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function click(element: HTMLElement): Promise<void> {
  fireEvent.click(element);
  await pass(0);
}

async function markDone(): Promise<void> {
  renderApp(<MarkButtons />);
  await click(screen.getByRole("button", { name: "Mark as done" }));
}

function dialog(): HTMLElement | null {
  return screen.queryByTestId("done-worktree-dialog");
}

function answer(name: string): Promise<void> {
  return click(screen.getByRole("button", { name }));
}

function finished(): boolean {
  const { queued, runningTaskIds } = useDoneWorktreeStore.getState();
  return queued.length === 0 && runningTaskIds.length === 0;
}

function agentHolder(activity: "working" | "idle"): WorktreeBusyHolder {
  return {
    ownerRef: {
      epicId: TASK_ID,
      ownerKind: "terminal-agent",
      ownerId: "agent",
    },
    holdKind: "terminal-agent-pty",
    activity,
    label: "agent",
  };
}

function shellHolder(epicId: string): WorktreeBusyHolder {
  return {
    ownerRef: { epicId, ownerKind: "chat", ownerId: `shell-${epicId}` },
    holdKind: "supervised-shell",
    activity: "working",
    label: "bun run dev cwd=/wt/feature",
  };
}

function successes() {
  return vi.spyOn(toast, "success");
}

function dialogText(): string {
  return screen.getByRole("dialog").textContent;
}

/** What a screen reader reads with the question. */
function description(): string {
  const id = screen.getByRole("dialog").getAttribute("aria-describedby");
  return document.getElementById(id ?? "")?.textContent ?? "";
}

function deletedPaths(): ReadonlyArray<string> {
  return boundary.commands.flatMap((command) =>
    command.targets.map((target) => target.worktreePath),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  boundary.hostIds = [];
  boundary.clients.clear();
  boundary.computers.clear();
  boundary.openedHosts.length = 0;
  boundary.commands.length = 0;
  boundary.openStreamTransport = fakeTransport;
  boundary.deletion = "removed";
  boundary.directory = [];
  resetNegotiatedManifests();
  boundary.removed = (paths) => {
    host.entries = host.entries.filter(
      (entry) => !paths.includes(entry.worktreePath),
    );
  };
  useDoneWorktreeStore.setState(useDoneWorktreeStore.getInitialState(), true);
  useAuthStore.setState({
    contextMetadata: { userId: ACCOUNT_ID, username: ACCOUNT_ID },
  });
  host = addComputer("host-a", "Box A");
  host.entries = [worktreeFixture({})];
  account = createOrganizationAccount({ catalog: [DONE], taskLabels: {} });
  file({ startedByMainChat: true, mainChatHostId: "host-a" });
});

afterEach(async () => {
  cleanup();
  await vi.runOnlyPendingTimersAsync();
  useDoneWorktreeStore.setState(useDoneWorktreeStore.getInitialState(), true);
  useProjectsStore.setState({ projects: [] });
  resetNegotiatedManifests();
  useAuthStore.setState({ contextMetadata: null });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("marking a main-chat task as done", () => {
  it("deletes a clean, pushed, unmerged worktree without asking, as a sweep of this task", async () => {
    const success = vi.spyOn(toast, "success");

    await markDone();

    expect(boundary.commands).toEqual([
      {
        source: "task_sweep",
        epicId: TASK_ID,
        targets: [{ worktreePath: PATH, stopOwners: false }],
      },
    ]);
    expect(dialog()).toBeNull();
    expect(success).toHaveBeenCalledExactlyOnceWith(
      'Deleted the worktree of "Fix login"',
    );
    expect(useDoneWorktreeStore.getState().keptHostIdsByTaskId).toEqual({});
    expect(finished()).toBe(true);
  });

  it("looks at nothing for a task the person started", async () => {
    file({ startedByMainChat: false, mainChatHostId: "host-a" });

    await markDone();

    expect(host.reads).toEqual([]);
    expect(boundary.commands).toEqual([]);
  });

  it("deletes nothing when the accepted label command then fails", async () => {
    account.state.saving = "failed";

    await markDone();

    expect(finished()).toBe(true);
    expect(host.reads).toEqual([]);
    expect(boundary.commands).toEqual([]);
  });

  it("waits for the label to be saved, then deletes", async () => {
    account.state.saving = "pending";
    await markDone();
    await pass(5_000);
    expect(host.reads).toEqual([]);

    account.state.saving = "saved";
    await pass(1_000);

    expect(deletedPaths()).toEqual([PATH]);
  });

  it("gives up on a label never confirmed, and looks at no worktree", async () => {
    account.state.saving = "pending";
    await markDone();

    await pass(60_000);

    expect(finished()).toBe(true);
    expect(host.reads).toEqual([]);
    expect(boundary.commands).toEqual([]);
    // Unread, so the computer it was started on is still said to hold one.
    expect(useDoneWorktreeStore.getState().keptHostIdsByTaskId).toEqual({
      [TASK_ID]: ["host-a"],
    });
  });

  it("deletes nothing when the task is marked not done before the deletion starts", async () => {
    const proof = Promise.withResolvers<void>();
    host.proofAnswer = proof.promise;
    await markDone();
    expect(host.reads).toEqual(["listing", "proof"]);

    // The frame that shows the label, without which there is none to remove.
    act(() => account.frame());
    await pass(0);
    // The host has not answered the command yet: the label still says done.
    account.state.answer = new Promise<void>(() => undefined);
    await click(screen.getByRole("button", { name: "Mark as not done" }));
    proof.resolve();
    await pass(0);

    expect(finished()).toBe(true);
    expect(boundary.commands).toEqual([]);
  });

  it("deletes nothing when the task is dismissed", async () => {
    renderApp(<MarkButtons />);

    await click(screen.getByRole("button", { name: "Dismiss task" }));

    expect(account.state.sent.map((action) => action.kind)).toContain("labels");
    expect(finished()).toBe(true);
    expect(host.reads).toEqual([]);
    expect(boundary.commands).toEqual([]);
  });

  it("calls the deletion off when a done task is dismissed before it starts", async () => {
    const proof = Promise.withResolvers<void>();
    host.proofAnswer = proof.promise;
    await markDone();
    act(() => account.frame());
    await pass(0);
    account.state.answer = new Promise<void>(() => undefined);

    await click(screen.getByRole("button", { name: "Dismiss task" }));
    proof.resolve();
    await pass(0);

    expect(finished()).toBe(true);
    expect(boundary.commands).toEqual([]);
  });

  it("keeps a worktree another task also uses, without asking", async () => {
    host.entries = [
      worktreeFixture({
        owners: [taskOwner(TASK_ID), taskOwner(OTHER_TASK_ID)],
      }),
    ];

    await markDone();

    expect(finished()).toBe(true);
    expect(dialog()).toBeNull();
    expect(boundary.commands).toEqual([]);
  });

  it("keeps a task done, and its worktree, when 'not done' is refused, and deletes on marking it again", async () => {
    const proof = Promise.withResolvers<void>();
    host.proofAnswer = proof.promise;
    await markDone();
    act(() => account.frame());
    await pass(0);
    account.state.refuses = () => true;

    await click(screen.getByRole("button", { name: "Mark as not done" }));
    proof.resolve();
    await pass(0);

    expect(finished()).toBe(true);
    expect(boundary.commands).toEqual([]);
    expect(useDoneWorktreeStore.getState().keptHostIdsByTaskId).toEqual({
      [TASK_ID]: ["host-a"],
    });

    account.state.refuses = () => false;
    await click(screen.getByRole("button", { name: "Mark as done" }));

    expect(deletedPaths()).toEqual([PATH]);
  });

  it("does not delete a worktree that became risky after the cached listing", async () => {
    host.stale = host.entries;
    host.entries = [worktreeFixture({ uncommittedCount: 1 })];

    await markDone();

    expect(boundary.commands).toEqual([]);
    expect(dialog()).not.toBeNull();
  });

  it("does not wait for a computer that never answers to delete on another", async () => {
    file({ startedByMainChat: true, mainChatHostId: null });
    const silent = addComputer("host-b", "Box B");
    silent.entries = [worktreeFixture({ worktreePath: "/wt/other" })];
    silent.proofAnswer = new Promise<void>(() => undefined);

    await markDone();

    expect(deletedPaths()).toEqual([PATH]);
  });

  it("deletes nothing when another device removes the label while the question is open", async () => {
    host.entries = [worktreeFixture({ uncommittedCount: 1 })];
    const info = vi.spyOn(toast, "info");
    await markDone();

    act(() =>
      account.receive({
        ...account.held(),
        taskLabels: { [TASK_ID]: { labels: [], removed: [] } },
      }),
    );
    await answer("Delete anyway");

    expect(boundary.commands).toEqual([]);
    expect(info).toHaveBeenCalledExactlyOnceWith(
      `Couldn't confirm that "Fix login" is still done, so its worktree was kept`,
    );
  });

  it.each([
    { change: "the account", act: () => account.signIn("user-2") },
    { change: "the computer", act: () => account.loseHost() },
  ])("deletes nothing when $change changes during the run", async (row) => {
    const proof = Promise.withResolvers<void>();
    host.proofAnswer = proof.promise;
    await markDone();
    expect(host.reads).toEqual(["listing", "proof"]);

    act(() => row.act());
    proof.resolve();
    await pass(0);

    expect(finished()).toBe(true);
    expect(boundary.commands).toEqual([]);
  });

  it.each([
    {
      outcome: "failed" as const,
      message: `Couldn't delete the worktree of "Fix login"`,
    },
    {
      outcome: "dropped" as const,
      message: `Lost contact while deleting the worktree of "Fix login", which may or may not be gone`,
    },
  ])("says so when the deletion $outcome", async ({ outcome, message }) => {
    boundary.deletion = outcome;
    const warning = vi.spyOn(toast, "warning");
    const success = vi.spyOn(toast, "success");

    await markDone();

    expect(warning.mock.calls.map((call) => call[0])).toEqual([message]);
    expect(success).not.toHaveBeenCalled();
    expect(useDoneWorktreeStore.getState().keptHostIdsByTaskId).toEqual({
      [TASK_ID]: ["host-a"],
    });
  });

  it("reads again until the host has resolved the facts", async () => {
    host.unresolvedProofs = 2;

    await markDone();
    expect(boundary.commands).toEqual([]);
    await pass(4_000);

    expect(deletedPaths()).toEqual([PATH]);
    expect(dialog()).toBeNull();
  });

  it("asks when the facts are never resolved", async () => {
    host.unresolvedProofs = Number.POSITIVE_INFINITY;

    await markDone();
    await pass(8_000);

    expect(screen.getByRole("dialog").textContent).toContain(
      "The check of this worktree did not finish",
    );
    expect(boundary.commands).toEqual([]);
  });

  it("deletes on the remote computer the task was started on", async () => {
    const remote = addComputer("host-remote", "Build box");
    remote.entries = [worktreeFixture({ worktreePath: "/wt/remote" })];
    file({ startedByMainChat: true, mainChatHostId: "host-remote" });

    await markDone();

    expect(host.reads).toEqual([]);
    expect(boundary.openedHosts).toEqual(["host-remote"]);
    expect(deletedPaths()).toEqual(["/wt/remote"]);
  });

  it("leaves a computer that cannot be reached, and says the worktree is kept", async () => {
    host.entries = [];
    const project = file({
      startedByMainChat: true,
      mainChatHostId: "host-remote",
    });
    boundary.directory = [
      ...boundary.directory,
      { hostId: "host-remote", label: "Build box", kind: "remote" },
    ];

    renderApp(
      <>
        <MarkButtons />
        <ProjectTasksTab project={project} onNewTask={() => undefined} />
      </>,
    );
    await click(screen.getByRole("button", { name: "Mark as done" }));
    act(() => account.frame());
    await pass(0);
    await click(screen.getByRole("button", { name: /^Done\s*1$/ }));

    expect(boundary.commands).toEqual([]);
    expect(screen.getByText("Worktree kept")).toBeTruthy();

    const info = vi.spyOn(toast, "info");
    await click(screen.getByRole("button", { name: "Delete worktree…" }));

    expect(boundary.commands).toEqual([]);
    expect(info).toHaveBeenCalledExactlyOnceWith(
      `Couldn't reach Build box, so the worktree of "Fix login" was kept`,
    );
  });
});

describe("the question about a done task's worktree", () => {
  beforeEach(() => {
    host.entries = [worktreeFixture({ uncommittedCount: 1 })];
    host.files = ["src/login.ts"];
  });

  it("names what would be lost, with the focus on keeping it", async () => {
    await markDone();

    const asked = screen.getByRole("dialog");
    expect(asked.textContent).toContain("Keep this task's worktree?");
    expect(asked.textContent).toContain("1 uncommitted change: src/login.ts");
    expect(document.activeElement?.textContent).toBe("Keep worktree");
  });

  it("keeps the worktree on Escape", async () => {
    await markDone();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await pass(0);

    expect(dialog()).toBeNull();
    expect(finished()).toBe(true);
    expect(boundary.commands).toEqual([]);
  });

  it("deletes on 'Delete anyway', stopping no agent", async () => {
    await markDone();

    await answer("Delete anyway");

    expect(boundary.commands.map((command) => command.targets)).toEqual([
      [{ worktreePath: PATH, stopOwners: false }],
    ]);
  });

  it("keeps the worktree when another account is signed in", async () => {
    await markDone();

    act(() => {
      useAuthStore.setState({
        contextMetadata: { userId: "user-2", username: "user-2" },
      });
    });
    await pass(0);

    expect(dialog()).toBeNull();
    expect(boundary.commands).toEqual([]);
  });

  it("goes away, keeping the worktree, when the task is marked not done", async () => {
    await markDone();
    act(() => account.frame());
    await pass(0);

    // Behind the open dialog, so it is not reachable by role.
    await click(screen.getByText("Mark as not done"));

    expect(dialog()).toBeNull();
    expect(boundary.commands).toEqual([]);
  });

  it("asks again when there is more to lose than it showed", async () => {
    await markDone();
    host.entries = [
      worktreeFixture({
        uncommittedCount: 1,
        branchStatus: { ahead: 1, behind: 0, mergedIntoDefault: false },
      }),
    ];

    await answer("Delete anyway");

    expect(boundary.commands).toEqual([]);
    expect(screen.getByRole("dialog").textContent).toContain(
      "1 commit on feat/x was never pushed",
    );
    await answer("Delete anyway");
    expect(deletedPaths()).toEqual([PATH]);
  });

  it("asks to stop an agent that started working since, before stopping it", async () => {
    await markDone();
    host.entries = [worktreeFixture({ uncommittedCount: 1, inUse: true })];
    host.holders = [agentHolder("working")];

    await answer("Delete anyway");

    expect(boundary.commands).toEqual([]);
    await answer("Stop and delete");
    expect(boundary.commands.map((command) => command.targets)).toEqual([
      [{ worktreePath: PATH, stopOwners: true }],
    ]);
  });

  it("asks before stopping a working agent, and keeping stops nothing", async () => {
    host.entries = [worktreeFixture({ inUse: true })];
    host.holders = [agentHolder("working")];

    await markDone();

    expect(screen.getByRole("dialog").textContent).toContain(
      "Stop the agent and delete the worktree?",
    );
    expect(boundary.commands).toEqual([]);
    await answer("Keep worktree");
    expect(boundary.commands).toEqual([]);
  });
});

describe("work inside submodules", () => {
  const WARNING = "may not be pushed, and would be lost";

  it.each([
    {
      state: "is at its pinned commit",
      arrange: () => {
        host.entries = [
          worktreeFixture({
            submodules: [submoduleFixture({ atPinnedCommit: true })],
          }),
        ];
      },
    },
    {
      state: "is only a gitlink row of the changes",
      arrange: () => {
        host.gitlinks = ["vendor/lib"];
      },
    },
    {
      state: "is only a submodule section of the changes",
      arrange: () => {
        host.submodules = ["vendor/lib"];
      },
    },
    {
      state: "is deinitialised, leaving only .gitmodules",
      arrange: () => {
        host.gitmodules = true;
      },
    },
    {
      state: "cannot be told as the folder could not be listed",
      arrange: () => {
        host.folder = "pruned";
      },
    },
    {
      state: "cannot be told as the listing stream fails",
      arrange: () => {
        host.folder = "closed";
      },
    },
    {
      state: "cannot be told as the listing is cut short of .gitmodules",
      arrange: () => {
        host.folder = "truncated";
      },
    },
    {
      state: "cannot be told by an older host",
      arrange: () => {
        negotiate("host-a", { changedFiles: 0, terminalList: 3 });
      },
    },
    {
      state: "cannot be told by one digest for both answers",
      arrange: () => {
        host.oneFingerprint = true;
      },
    },
    {
      state: "cannot be told as the changes are unreadable",
      arrange: () => {
        host.filesFail = true;
      },
    },
  ])("asks when a submodule $state", async ({ arrange }) => {
    arrange();

    await markDone();

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(WARNING);
  });

  it("asks when the listing never answers, once it is given up on", async () => {
    host.folder = "silent";

    await markDone();
    expect(dialog()).toBeNull();
    await pass(30_000);

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(WARNING);
  });
});

describe("what still runs in a done task's worktree", () => {
  const terminal = (
    scope: "epic" | "independent",
    activeProcessName: string | null | undefined,
  ) => ({ scope, folder: `${PATH}/src`, activeProcessName });

  it.each(["epic", "independent"] as const)(
    "asks, naming the program in a terminal of the %s scope, and stops no agent",
    async (scope) => {
      host.terminals = [terminal(scope, "vim")];

      await markDone();

      expect(boundary.commands).toEqual([]);
      expect(dialogText()).toContain(
        "A terminal is running vim. Deleting closes it",
      );
      expect(dialogText()).not.toContain("agent is still working");
      await answer("Stop and delete");
      expect(boundary.commands.map((command) => command.targets)).toEqual([
        [{ worktreePath: PATH, stopOwners: false }],
      ]);
    },
  );

  it("deletes under an idle terminal", async () => {
    host.terminals = [terminal("epic", null)];

    await markDone();

    expect(deletedPaths()).toEqual([PATH]);
  });

  it.each([
    {
      state: "cannot be listed",
      arrange: () => {
        host.terminalsFail = true;
      },
    },
    {
      state: "are listed by an older host",
      arrange: () => {
        negotiate("host-a", { changedFiles: 1, terminalList: 1 });
      },
    },
    {
      state: "do not say what they run",
      arrange: () => {
        host.terminals = [terminal("epic", undefined)];
      },
    },
  ])("asks when terminals $state", async ({ arrange }) => {
    arrange();

    await markDone();

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(
      "It is unknown whether a program is running in a terminal there",
    );
  });

  it.each([
    {
      state: "cannot be read",
      arrange: () => {
        host.holdersFail = true;
      },
    },
    { state: "name nobody", arrange: () => undefined },
  ])(
    "keeps a worktree in use whose holders $state, without asking",
    async ({ arrange }) => {
      host.entries = [worktreeFixture({ inUse: true })];
      arrange();
      const info = vi.spyOn(toast, "info");

      await markDone();

      expect(finished()).toBe(true);
      expect(dialog()).toBeNull();
      expect(boundary.commands).toEqual([]);
      expect(info).toHaveBeenCalledExactlyOnceWith(
        `Something is still running in the worktree of "Fix login", so it was kept`,
      );
    },
  );

  it.each([
    { holdKind: "supervised-shell" as const, inUse: true },
    { holdKind: "active-run-cwd" as const, inUse: true },
  ])(
    "keeps and stops nothing under another task's $holdKind",
    async ({ holdKind, inUse }) => {
      host.entries = [worktreeFixture({ inUse })];
      host.holders = [{ ...shellHolder(OTHER_TASK_ID), holdKind }];
      const info = vi.spyOn(toast, "info");

      await markDone();

      expect(finished()).toBe(true);
      expect(dialog()).toBeNull();
      expect(boundary.commands).toEqual([]);
      expect(info).toHaveBeenCalledExactlyOnceWith(
        `The worktree of "Fix login" was kept: another task also uses it`,
      );
    },
  );

  it("does not call an idle agent session a working agent", async () => {
    host.entries = [worktreeFixture({ inUse: true })];
    host.holders = [agentHolder("idle")];

    await markDone();

    expect(dialogText()).toContain("An agent's terminal session is open");
    expect(dialogText()).not.toContain("agent is still working");
  });
});

describe("asking again after a change the words do not show", () => {
  it.each([
    {
      change: "another file, past the named ones",
      sentence: "Files were changed again.",
      apply: () => {
        host.files = ["a", "b", "c", "e"];
      },
    },
    {
      change: "other content",
      sentence: "Files were changed again.",
      apply: () => {
        host.fingerprint = "2";
      },
    },
    {
      change: "later activity",
      sentence: "There was new activity there.",
      apply: () => {
        host.entries = [
          worktreeFixture({ uncommittedCount: 4, lastActivityAt: 2 }),
        ];
      },
    },
  ])("asks again after $change", async ({ apply, sentence }) => {
    host.entries = [worktreeFixture({ uncommittedCount: 4 })];
    host.files = ["a", "b", "c", "d"];
    await markDone();
    expect(dialogText()).not.toContain("Something changed");

    apply();
    await answer("Delete anyway");

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(
      `Something changed since you were last asked. ${sentence}`,
    );
    await answer("Delete anyway");
    expect(deletedPaths()).toEqual([PATH]);
  });
});

describe("the question about several worktrees", () => {
  const unpushed = worktreeFixture({
    worktreePath: "/wt/second",
    repoLabel: "acme/site",
    branch: "feat/y",
    branchStatus: { ahead: 1, behind: 0, mergedIntoDefault: false },
  });

  it("lists each with its repository and branch, in the plural", async () => {
    host.entries = [worktreeFixture({ uncommittedCount: 1 }), unpushed];

    await markDone();

    const text = dialogText();
    expect(text).toContain("Keep this task's 2 worktrees?");
    expect(text).toContain("acme/app · feat/x");
    expect(text).toContain("acme/site · feat/y");
    // The computer is named in a heading only when there are two.
    expect(text).not.toContain("· Box A");
    expect(text).toContain(
      "1 of its 2 worktrees has work that exists nowhere else",
    );
    expect(text).toContain("Deleting them removes the 2 folders");
    expect(screen.getByRole("button", { name: "Keep worktrees" })).toBeTruthy();
    await answer("Delete all 2 anyway");
    expect(deletedPaths()).toEqual([PATH, "/wt/second"]);
  });

  it("names the computers when there are two, and claims nothing as lost for unproven work", async () => {
    file({ startedByMainChat: true, mainChatHostId: null });
    host.entries = [
      worktreeFixture({
        branchStatus: { ahead: null, behind: null, mergedIntoDefault: false },
        prState: "none",
      }),
    ];
    const other = addComputer("host-b", "Box B");
    other.entries = [unpushed];

    await markDone();

    expect(dialogText()).toContain("acme/app · feat/x · Box A");
    expect(dialogText()).toContain("acme/site · feat/y · Box B");
    expect(dialogText()).not.toContain("exists nowhere else");
  });

  it("reads the losses and that it cannot be undone as the description", async () => {
    host.entries = [worktreeFixture({ uncommittedCount: 1 })];
    host.files = ["src/login.ts"];

    await markDone();

    expect(description()).toContain("1 uncommitted change: src/login.ts");
    expect(description()).toContain("This cannot be undone.");
  });
});

describe("an agent that keeps writing", () => {
  beforeEach(() => {
    host.entries = [
      worktreeFixture({ uncommittedCount: 1, inUse: true, lastActivityAt: 1 }),
    ];
    host.files = ["a"];
    host.holders = [agentHolder("working")];
  });

  function write(): void {
    host.files = ["a", "b"];
    host.fingerprint = "2";
    host.entries = [
      worktreeFixture({ uncommittedCount: 2, inUse: true, lastActivityAt: 2 }),
    ];
  }

  it("says that what it writes goes too, and 'Stop and delete' is enough", async () => {
    await markDone();
    expect(dialogText()).toContain(
      "Anything written there until it is stopped is deleted too.",
    );

    write();
    await answer("Stop and delete");

    expect(boundary.commands.map((command) => command.targets)).toEqual([
      [{ worktreePath: PATH, stopOwners: true }],
    ]);
  });

  it.each([
    {
      writer: "an agent's shell",
      inUse: true,
      start: () => {
        host.holders = [shellHolder(TASK_ID)];
      },
    },
    {
      writer: "a program in a terminal",
      inUse: false,
      start: () => {
        host.holders = [];
        host.terminals = [
          { scope: "epic", folder: PATH, activeProcessName: "npm" },
        ];
      },
    },
  ])(
    "takes one 'Stop and delete' while $writer keeps writing",
    async ({ inUse, start }) => {
      host.entries = [
        worktreeFixture({ uncommittedCount: 1, inUse, lastActivityAt: 1 }),
      ];
      start();
      await markDone();

      write();
      host.entries = [
        worktreeFixture({ uncommittedCount: 2, inUse, lastActivityAt: 2 }),
      ];
      await answer("Stop and delete");

      expect(dialog()).toBeNull();
      expect(boundary.commands.map((command) => command.targets)).toEqual([
        [{ worktreePath: PATH, stopOwners: inUse }],
      ]);
    },
  );

  it.each([
    {
      change: "a shell it did not show",
      sentence: "What is running there changed.",
      apply: () => {
        host.holders = [agentHolder("working"), shellHolder(TASK_ID)];
      },
    },
    {
      change: "a program in a terminal",
      sentence: "What is running there changed.",
      apply: () => {
        host.terminals = [
          { scope: "epic", folder: PATH, activeProcessName: "vim" },
        ];
      },
    },
    {
      change: "another branch",
      sentence: "The branch changed.",
      apply: () => {
        host.entries = [
          worktreeFixture({
            uncommittedCount: 1,
            inUse: true,
            branch: "feat/z",
          }),
        ];
      },
    },
    {
      change: "a submodule",
      sentence: "Its submodules changed.",
      apply: () => {
        host.gitmodules = true;
      },
    },
  ])("asks again about $change", async ({ apply, sentence }) => {
    await markDone();

    apply();
    await answer("Stop and delete");

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(
      `Something changed since you were last asked. ${sentence}`,
    );
  });
});

describe("what runs there changing under the question", () => {
  const AGAIN = "Something changed since you were last asked.";

  function held(holders: WorktreeBusyHolder[]): void {
    host.entries = [
      worktreeFixture({ uncommittedCount: 1, inUse: holders.length > 0 }),
    ];
    host.holders = holders;
  }

  const shell = (holderId: string): WorktreeBusyHolder => ({
    ...shellHolder(TASK_ID),
    holderId,
  });
  const chat = (chatTier: "background" | "turn"): WorktreeBusyHolder => ({
    ownerRef: { epicId: TASK_ID, ownerKind: "chat", ownerId: "chat" },
    holdKind: "chat-turn",
    activity: "working",
    label: "chat",
    holderId: "chat",
    chatTier,
  });

  it.each([
    {
      change: "an idle agent session starts working",
      before: [agentHolder("idle")],
      after: [agentHolder("working")],
    },
    {
      change: "a second shell of the same agent starts",
      before: [shell("one")],
      after: [shell("one"), shell("two")],
    },
    {
      change: "the shell is swapped for another",
      before: [shell("one")],
      after: [shell("two")],
    },
    {
      change: "a chat with background work starts a turn",
      before: [chat("background")],
      after: [chat("turn")],
    },
  ])("asks again when $change", async ({ before, after }) => {
    held(before);
    await markDone();

    held(after);
    await answer("Stop and delete");

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(`${AGAIN} What is running there changed.`);
  });

  it("asks again when a file was edited and the program shown has ended", async () => {
    held([]);
    host.files = ["a"];
    host.terminals = [
      { scope: "epic", folder: PATH, activeProcessName: "npm" },
    ];
    await markDone();

    host.terminals = [];
    host.files = ["a", "b"];
    await answer("Stop and delete");

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(`${AGAIN} Files were changed again.`);
  });

  it("asks again when an idle session got work, wrote and went idle", async () => {
    held([agentHolder("idle")]);
    host.files = ["a"];
    await markDone();

    host.files = ["a", "b"];
    host.fingerprint = "2";
    await answer("Stop and delete");

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain(`${AGAIN} Files were changed again.`);
  });

  it.each([
    {
      ended: "the agent finished",
      arrange: () => held([agentHolder("working")]),
      end: () => held([]),
    },
    {
      ended: "the program is gone",
      arrange: () => {
        held([]);
        host.terminals = [
          { scope: "epic", folder: PATH, activeProcessName: "npm" },
        ];
      },
      end: () => {
        host.terminals = [];
      },
    },
  ])("does not ask again when only $ended", async ({ arrange, end }) => {
    arrange();
    await markDone();

    end();
    await answer("Stop and delete");

    expect(dialog()).toBeNull();
    expect(deletedPaths()).toEqual([PATH]);
  });
});

describe("a change under an idle worktree's question", () => {
  it.each([
    {
      change: "a program started in a terminal",
      apply: () => {
        host.terminals = [
          { scope: "epic", folder: PATH, activeProcessName: "vim" },
        ];
      },
    },
    {
      change: "a submodule",
      apply: () => {
        host.gitmodules = true;
      },
    },
  ])("asks again about $change", async ({ apply }) => {
    host.entries = [worktreeFixture({ uncommittedCount: 1 })];
    await markDone();

    apply();
    await answer("Delete anyway");

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain("Something changed");
  });
});

describe("a worktree the host leaves out of its answer", () => {
  const other = worktreeFixture({ worktreePath: "/wt/other" });
  const LEFT = `Couldn't check a worktree of "Fix login", so it was left as it is`;

  it("leaves it, deletes the others, says so once and keeps the record", async () => {
    host.entries = [worktreeFixture({}), other];
    host.omitted = ["/wt/other"];
    const info = vi.spyOn(toast, "info");
    const success = successes();

    await markDone();

    expect(deletedPaths()).toEqual([PATH]);
    expect(info).toHaveBeenCalledExactlyOnceWith(LEFT);
    expect(success).toHaveBeenCalledExactlyOnceWith(
      'Deleted a worktree of "Fix login"',
    );
    expect(useDoneWorktreeStore.getState().keptHostIdsByTaskId).toEqual({
      [TASK_ID]: ["host-a"],
    });
  });

  it("does not stop another's deletion after the answer", async () => {
    host.entries = [
      worktreeFixture({ uncommittedCount: 1 }),
      { ...other, uncommittedCount: 1 },
    ];
    await markDone();
    host.omitted = ["/wt/other"];
    const info = vi.spyOn(toast, "info");

    await answer("Delete all 2 anyway");

    expect(deletedPaths()).toEqual([PATH]);
    expect(info).toHaveBeenCalledExactlyOnceWith(LEFT);
    expect(useDoneWorktreeStore.getState().keptHostIdsByTaskId).toEqual({
      [TASK_ID]: ["host-a"],
    });
  });
});

describe("a safe and a risky worktree", () => {
  it("reports the deletion before asking about the remaining one", async () => {
    host.entries = [
      worktreeFixture({}),
      worktreeFixture({ worktreePath: "/wt/risky", uncommittedCount: 1 }),
    ];
    const success = successes();

    await markDone();

    expect(success).toHaveBeenCalledExactlyOnceWith(
      'Deleted a worktree of "Fix login"',
    );
    expect(dialogText()).toContain(
      "Another of its worktrees was already deleted. This is about the remaining one.",
    );
    await answer("Keep worktree");
    expect(success).toHaveBeenCalledTimes(1);
  });
});

describe("what changed while the facts were read", () => {
  beforeEach(() => {
    host.entries = [worktreeFixture({ uncommittedCount: 1 })];
  });

  it.each([
    {
      change: "the account",
      apply: () => {
        account.signIn("user-2");
        useAuthStore.setState({
          contextMetadata: { userId: "user-2", username: "user-2" },
        });
      },
      respond: () => pass(0),
    },
    {
      change: "the computer",
      apply: () => account.loseHost(),
      respond: () => answer("Delete anyway"),
    },
  ])(
    "says at once that $change changed, and deletes nothing",
    async ({ apply, respond }) => {
      await markDone();
      const info = vi.spyOn(toast, "info");

      act(apply);
      await respond();

      expect(finished()).toBe(true);
      expect(boundary.commands).toEqual([]);
      expect(info).toHaveBeenCalledExactlyOnceWith(
        `The account or computer changed, so the worktree of "Fix login" was kept`,
      );
    },
  );

  it("does not wait out a label of an account that is gone", async () => {
    host.entries = [worktreeFixture({})];
    const listing = Promise.withResolvers<void>();
    host.listingAnswer = listing.promise;
    await markDone();

    account.signIn("user-2");
    listing.resolve();
    await pass(0);

    expect(finished()).toBe(true);
    expect(host.reads).toEqual(["listing"]);
  });

  it("does not delete when the label is removed during the proof", async () => {
    host.entries = [worktreeFixture({})];
    const proof = Promise.withResolvers<void>();
    host.proofAnswer = proof.promise;
    await markDone();
    expect(host.reads).toEqual(["listing", "proof"]);
    const info = vi.spyOn(toast, "info");

    act(() =>
      account.receive({
        ...account.held(),
        taskLabels: { [TASK_ID]: { labels: [], removed: [] } },
      }),
    );
    proof.resolve();
    await pass(0);

    expect(boundary.commands).toEqual([]);
    expect(info).toHaveBeenCalledExactlyOnceWith(
      `Couldn't confirm that "Fix login" is still done, so its worktree was kept`,
    );
  });

  it("waits for a label on its way again before reading the facts", async () => {
    host.entries = [worktreeFixture({})];
    const listing = Promise.withResolvers<void>();
    host.listingAnswer = listing.promise;
    await markDone();

    account.state.saving = "pending";
    listing.resolve();
    await pass(5_000);
    expect(host.reads).toEqual(["listing"]);

    account.state.saving = "saved";
    await pass(1_000);
    expect(deletedPaths()).toEqual([PATH]);
  });

  it("waits for a label on its way before reading the facts again after the answer", async () => {
    await markDone();
    account.state.saving = "pending";

    await answer("Delete anyway");
    await pass(5_000);
    expect(host.reads).toEqual(["listing", "proof"]);

    account.state.saving = "saved";
    await pass(1_000);
    expect(deletedPaths()).toEqual([PATH]);
  });
});

describe("facts one read does not show", () => {
  it("asks about a file only the answer without submodules lists", async () => {
    host.files = ["a"];
    host.nestedEmpty = true;

    await markDone();

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain("1 uncommitted change: a");
  });

  it("counts a terminal in a Windows worktree whatever the case and separators", async () => {
    host.entries = [worktreeFixture({ worktreePath: "C:\\wt\\Feature" })];
    host.terminals = [
      { scope: "epic", folder: "c:/WT/feature/src", activeProcessName: "vim" },
    ];

    await markDone();

    expect(boundary.commands).toEqual([]);
    expect(dialogText()).toContain("A terminal is running vim");
  });
});

describe("a done task's row", () => {
  function renderDoneRow(): void {
    const project = file({ startedByMainChat: false, mainChatHostId: null });
    account = createOrganizationAccount({
      catalog: [DONE],
      taskLabels: { [TASK_ID]: [applied(DONE)] },
    });
    renderTab(project);
  }

  /** The tab also offers to start the main chat, which reads the host runtime. */
  function renderTab(project: Project): void {
    renderApp(
      <HostRuntimeTestProvider>
        <ProjectTasksTab project={project} onNewTask={() => undefined} />
      </HostRuntimeTestProvider>,
    );
  }

  async function openFold(): Promise<HTMLElement> {
    await pass(0);
    await click(screen.getByRole("button", { name: /^Done\s*1$/ }));
    return screen.getByRole("list", { name: "Done tasks" });
  }

  it("says its worktree is kept and deletes it when asked, also for a task the person started", async () => {
    renderDoneRow();
    const fold = await openFold();
    expect(within(fold).getByText("Worktree kept")).toBeTruthy();

    await click(within(fold).getByRole("button", { name: "Delete worktree…" }));

    expect(deletedPaths()).toEqual([PATH]);
    expect(within(fold).queryByText("Worktree kept")).toBeNull();
  });

  it("names the other task using the worktree, and offers no deletion", async () => {
    host.entries = [
      worktreeFixture({
        owners: [taskOwner(TASK_ID), taskOwner(OTHER_TASK_ID)],
      }),
    ];

    renderDoneRow();
    const fold = await openFold();

    expect(within(fold).getByText('Also used by "Add search"')).toBeTruthy();
    expect(
      within(fold).queryByRole("button", { name: "Delete worktree…" }),
    ).toBeNull();
  });

  it("waits for a label command still on its way before deleting", async () => {
    renderDoneRow();
    act(() =>
      account.receive({
        ...account.held(),
        pending: [
          {
            commandIds: ["elsewhere"],
            scope: `labels:${TASK_ID}`,
            status: "queued",
          },
        ],
      }),
    );
    const fold = await openFold();

    await click(within(fold).getByRole("button", { name: "Delete worktree…" }));
    await pass(3_000);
    expect(boundary.commands).toEqual([]);

    act(() => account.receive({ ...account.held(), pending: [] }));
    await pass(1_000);
    expect(deletedPaths()).toEqual([PATH]);
  });

  /** "Delete worktree…", with `change` arriving while the facts are read. */
  async function deleteWhile(change: () => OrganizationView): Promise<void> {
    const proof = Promise.withResolvers<void>();
    host.proofAnswer = proof.promise;
    renderDoneRow();
    const fold = await openFold();
    await click(within(fold).getByRole("button", { name: "Delete worktree…" }));
    expect(host.reads).toContain("proof");

    act(() => account.receive(change()));
    proof.resolve();
    await pass(0);
  }

  const onItsWay = (): OrganizationView["pending"] => [
    {
      commandIds: ["elsewhere"],
      scope: `labels:${TASK_ID}`,
      status: "queued",
    },
  ];

  it("deletes though an unrelated label change appeared during the read", async () => {
    await deleteWhile(() => ({ ...account.held(), pending: onItsWay() }));

    expect(deletedPaths()).toEqual([PATH]);
  });

  it("keeps when a removal of Done appeared during the read", async () => {
    await deleteWhile(() => ({
      ...account.held(),
      pending: onItsWay(),
      taskLabels: { [TASK_ID]: { labels: [], removed: [] } },
    }));

    expect(boundary.commands).toEqual([]);
  });

  it("does not answer the next question with a double click on the one before", async () => {
    host.entries = [
      worktreeFixture({ uncommittedCount: 1 }),
      worktreeFixture({
        worktreePath: "/wt/second",
        uncommittedCount: 1,
        owners: [taskOwner(OTHER_TASK_ID)],
      }),
    ];
    const project = file({ startedByMainChat: false, mainChatHostId: null });
    account = createOrganizationAccount({
      catalog: [DONE],
      taskLabels: {
        [TASK_ID]: [applied(DONE)],
        [OTHER_TASK_ID]: [applied(DONE)],
      },
    });
    renderTab(project);
    await pass(0);
    await click(screen.getByRole("button", { name: /^Done\s*2$/ }));
    for (const button of screen.getAllByRole("button", {
      name: "Delete worktree…",
    })) {
      await click(button);
    }

    const confirm = () => screen.getByRole("button", { name: "Delete anyway" });
    fireEvent.click(confirm(), { detail: 1 });
    await pass(0);
    fireEvent.click(confirm(), { detail: 2 });
    await pass(0);

    expect(boundary.commands).toHaveLength(1);
    expect(dialog()).not.toBeNull();
  });

  it("drops 'Worktree kept' for a computer that has left the account", async () => {
    host.entries = [];
    useDoneWorktreeStore.setState({
      keptHostIdsByTaskId: { [TASK_ID]: ["host-removed"] },
    });

    renderDoneRow();
    const fold = await openFold();

    expect(within(fold).queryByText("Worktree kept")).toBeNull();
  });

  it("forgets a remembered computer once it answers with no worktree", async () => {
    host.entries = [];
    useDoneWorktreeStore.setState({
      keptHostIdsByTaskId: { [TASK_ID]: ["host-a"] },
    });

    renderDoneRow();
    await openFold();
    await pass(0);

    expect(useDoneWorktreeStore.getState().keptHostIdsByTaskId).toEqual({});
  });

  it("says nothing once no worktree is left", async () => {
    host.entries = [];

    renderDoneRow();
    const fold = await openFold();

    expect(within(fold).queryByText("Worktree kept")).toBeNull();
  });
});
