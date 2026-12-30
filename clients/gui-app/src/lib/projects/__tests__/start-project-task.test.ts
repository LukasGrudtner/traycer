/**
 * Starting a task from one block of a main chat's reply: at most one task,
 * through reloads, other windows, lost answers and refused storage.
 */
import { markTargetAnswer } from "@traycer/protocol/host-transport/remote/rpc-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HostRpcError,
  HostRequestAbortedError,
} from "@traycer/protocol/host-transport/remote/rpc-types";
import { taskFixtures } from "@/lib/projects/__tests__/project-fixtures";
import {
  projectTaskStartId,
  type StartProjectTaskRequest,
} from "@/lib/projects/start-project-task";
import {
  readTaskStart,
  writeTaskStart,
} from "@/stores/projects/project-task-starts-store";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import {
  CREATED,
  createError,
  dismiss,
  fakeComputer,
  HOST_ID,
  lostAnswer,
  onlyCreate,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";

const REQUEST_ID = "main-chat:message-1:0";
/** Longer than a create may still be making its task unseen. */
const SETTLED_MS = 150_000;
/** Both waits for a task whose answer was lost. */
const BOTH_POLLS_MS = 121_000;

let computer: FakeComputer;

beforeEach(() => {
  resetStartTaskState();
  signIn();
  seedProject({});
  computer = fakeComputer();
});

afterEach(() => {
  computer.queryClient.clear();
  Reflect.deleteProperty(navigator, "locks");
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStartTaskState();
});

/** A create the computer has not answered yet. */
function holdCreate(): { readonly answer: () => void } {
  let answer: () => void = () => undefined;
  const response = new Promise<typeof CREATED>((resolve) => {
    answer = () => resolve(CREATED);
  });
  computer.create = () => response;
  return { answer: () => answer() };
}

/** The first attempt: its answer is lost and the task is not found. */
async function loseTheAnswer(): Promise<void> {
  computer.create = () => Promise.reject(lostAnswer());
  computer.task = "confirmed-absent";
  const first = start(computer, request({}));
  await vi.advanceTimersByTimeAsync(BOTH_POLLS_MS);
  await expect(first).resolves.toEqual({
    status: "failed",
    reason: "No answer came back, and the task was not found.",
  });
  computer.create = () => Promise.resolve(CREATED);
}

/** What a window that closed mid-create leaves behind. */
function storeStarting(createSentAt: number | null): void {
  writeTaskStart(REQUEST_ID, {
    start: { status: "starting" },
    createSentAt,
    branchByPath: {},
    updatedAt: Date.now(),
  });
}

type LockRun = (lock: { readonly name: string } | null) => Promise<unknown>;

/** The Web Locks of a shell that has them, shared by every window. */
function installWebLocks(): {
  readonly held: () => string[];
  /** Takes a free name as another window would; returns its release. */
  readonly hold: (name: string) => () => void;
} {
  /** Each held name, with those waiting for it. */
  const locks = new Map<string, Array<() => void>>();
  const release = (name: string) => () => {
    const next = locks.get(name)?.shift();
    if (next === undefined) locks.delete(name);
    else next();
  };
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      // Both forms: waiting a turn, and only if the name is free.
      request: async (
        name: string,
        second: LockRun | { readonly ifAvailable: boolean },
        third: LockRun | undefined,
      ) => {
        const run = typeof second === "function" ? second : third;
        if (run === undefined) throw new Error("no lock callback");
        const waiting = locks.get(name);
        if (waiting === undefined) locks.set(name, []);
        else if (typeof second !== "function") return run(null);
        else await new Promise<void>((resolve) => waiting.push(resolve));
        try {
          return await run({ name });
        } finally {
          release(name)();
        }
      },
    },
  });
  return {
    held: () => [...locks.keys()],
    hold: (name) => {
      locks.set(name, []);
      return release(name);
    },
  };
}

/** A first create that stays unanswered until refused; later ones succeed. */
function holdRefusal(): { readonly refuse: () => void } {
  let refuse: () => void = () => undefined;
  const response = new Promise<typeof CREATED>((_resolve, reject) => {
    refuse = () => reject(createError("No space left."));
  });
  computer.create = () =>
    computer.creates.length === 1 ? response : Promise.resolve(CREATED);
  return { refuse: () => refuse() };
}

describe("repeating a request", () => {
  it("answers with the task already started, whatever the repeat says", async () => {
    const first = await start(computer, request({}));
    const again = await start(
      computer,
      request({ title: "Another title", brief: "Other", asked: "click" }),
    );

    const { request: sent, chat } = onlyCreate(computer);
    expect(first).toMatchObject({
      status: "started",
      taskId: sent.epic.id,
      chatId: chat.chatId,
      hostId: HOST_ID,
    });
    expect(again).toEqual(first);
    // Name-based ids, so that another window derives the same ones.
    expect(sent.epic.id[14]).toBe("5");
    expect(chat.chatId[14]).toBe("5");
    expect(chat.chatId).not.toBe(sent.epic.id);
  });

  it("derives the same ids after the record is gone, and others per block", async () => {
    await start(computer, request({}));
    window.localStorage.clear();
    await start(computer, request({}));
    await start(computer, request({ blockIndex: 1 }));

    const ids = computer.creates.map((create) => [
      create.epic.id,
      create.chat?.chatId,
      create.chat?.initialMessage?.messageId,
      create.chat?.initialMessage?.clientActionId,
    ]);
    expect(ids[1]).toEqual(ids[0]);
    expect(new Set([...ids[0], ...ids[2]]).size).toBe(8);
  });

  it("names a request by chat, reply and block", () => {
    expect(
      projectTaskStartId({
        chatId: "main-chat",
        messageId: "message-1",
        blockIndex: 0,
      }),
    ).toBe(REQUEST_ID);
  });
});

describe("at most one task", () => {
  it("sends one create while the first call is still running", async () => {
    const held = holdCreate();
    const first = start(computer, request({}));
    const second = start(computer, request({}));

    await expect(second).resolves.toEqual({ status: "starting" });
    held.answer();
    await expect(first).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(1);
  });

  it("makes only a click wait for another window's lock", async () => {
    const release = installWebLocks().hold(
      `traycer:project-task-start:${REQUEST_ID}`,
    );

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "starting",
    });
    const clicked = start(computer, request({ asked: "click" }));
    expect(computer.creates).toHaveLength(0);
    expect(readTaskStart(REQUEST_ID)).toBeNull();

    release();
    await expect(clicked).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(1);
  });

  it("has a click wait for the running call, then act on its record", async () => {
    const held = holdRefusal();
    const first = start(computer, request({}));
    const clicked = start(computer, request({ asked: "click" }));
    await vi.waitFor(() => {
      expect(computer.creates).toHaveLength(1);
    });
    held.refuse();

    await expect(first).resolves.toMatchObject({ status: "failed" });
    await expect(clicked).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(2);
  });

  it("has a dismiss wait for the running call, then set it aside", async () => {
    const held = holdRefusal();
    const first = start(computer, request({}));
    const dismissed = dismiss(computer, request({}));
    await vi.waitFor(() => {
      expect(computer.creates).toHaveLength(1);
    });
    held.refuse();

    await first;
    await expect(dismissed).resolves.toEqual({ status: "dismissed" });
    expect(readTaskStart(REQUEST_ID)?.start).toEqual({ status: "dismissed" });
  });

  it("holds the Web Lock for as long as its create runs", async () => {
    const locks = installWebLocks();
    const held = holdCreate();
    const first = start(computer, request({}));
    await vi.waitFor(() => {
      expect(computer.creates).toHaveLength(1);
    });

    expect(locks.held()).toContain(`traycer:project-task-start:${REQUEST_ID}`);
    await expect(start(computer, request({}))).resolves.toEqual({
      status: "starting",
    });
    held.answer();
    await first;
    expect(computer.creates).toHaveLength(1);
    expect(locks.held()).toEqual([]);
  });

  it("does not send a second create for a task the computer already has", async () => {
    computer.task = "exists";

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "started",
      filed: true,
    });
    expect(computer.creates).toHaveLength(0);
  });
});

describe("a failed or dismissed request", () => {
  it("tries again only when the person asks, at once when surely refused", async () => {
    computer.create = () => Promise.reject(createError("No space left."));
    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "The task could not be created.",
    });
    expect(readTaskStart(REQUEST_ID)?.createSentAt).toBeNull();
    computer.create = () => Promise.resolve(CREATED);

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "failed",
    });
    expect(computer.creates).toHaveLength(1);
    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(2);
  });

  it("reports a create the computer answered with a refusal", async () => {
    computer.create = () =>
      Promise.resolve({
        ...CREATED,
        refusal: {
          kind: "local-store-unavailable",
          message: "The local store is unavailable.",
          remedy: "Restart Traycer.",
        },
      });

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "The local store is unavailable.",
    });
    expect(
      selectProject(useProjectsStore.getState(), "project-a")?.tasks,
    ).toEqual([]);
  });

  it("stays dismissed", async () => {
    await dismiss(computer, request({}));

    await expect(start(computer, request({ asked: "click" }))).resolves.toEqual(
      { status: "dismissed" },
    );
    expect(computer.creates).toHaveLength(0);
  });

  it("cannot be dismissed once its task exists, nor while it is being made", async () => {
    const held = holdCreate();
    const first = start(computer, request({}));
    const whileMade = dismiss(computer, request({}));
    held.answer();
    await first;
    await expect(whileMade).resolves.toMatchObject({ status: "started" });

    await dismiss(computer, request({}));
    expect(readTaskStart(REQUEST_ID)?.start.status).toBe("started");
  });
});

describe("why a create was refused", () => {
  const REASON =
    "Couldn't create worktree for /x\nfatal: 'main' is already checked out";

  it("is told in the computer's own words", async () => {
    computer.create = () => {
      const answer = HostRpcError.fromWireEnvelope(
        { code: "RPC_ERROR", message: REASON },
        "req-create",
        "epic.create",
      );
      markTargetAnswer(answer);
      return Promise.reject(answer);
    };

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: REASON,
    });
    expect(readTaskStart(REQUEST_ID)?.start).toEqual({
      status: "failed",
      reason: REASON,
    });
  });

  it.each([
    {
      kind: "an error made on this device",
      error: createError("Cannot call host RPC without an active host"),
    },
    {
      kind: "a request dropped before it was sent",
      error: new HostRequestAbortedError({
        message: "socket closed",
        requestId: "req-create",
        method: "epic.create",
        mayHaveDispatched: false,
      }),
    },
  ])("is not the text of $kind", async ({ error }) => {
    computer.create = () => Promise.reject(error);

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "The task could not be created.",
    });
  });
});

describe("an uncertain outcome", () => {
  it("takes the task as started when it is then found", async () => {
    vi.useFakeTimers();
    computer.create = () => {
      computer.task = "exists";
      return Promise.reject(lostAnswer());
    };

    const started = start(computer, request({}));
    await vi.advanceTimersByTimeAsync(BOTH_POLLS_MS);

    await expect(started).resolves.toMatchObject({
      status: "started",
      filed: true,
    });
    expect(computer.creates).toHaveLength(1);
  });

  it("refuses to try again while the first create may still be running", async () => {
    vi.useFakeTimers();
    await loseTheAnswer();

    await expect(start(computer, request({ asked: "click" }))).resolves.toEqual(
      {
        status: "failed",
        reason:
          "An earlier attempt may still be running. Try again in a few minutes.",
      },
    );
    expect(computer.creates).toHaveLength(1);
  });

  it.each(["confirmed-absent", "not-permitted"] as const)(
    "creates again later once the task is %s",
    async (verdict) => {
      vi.useFakeTimers();
      await loseTheAnswer();
      await vi.advanceTimersByTimeAsync(SETTLED_MS);
      computer.task = verdict;

      await expect(
        start(computer, request({ asked: "click" })),
      ).resolves.toMatchObject({ status: "started" });
      expect(computer.creates).toHaveLength(2);
      expect(computer.creates[1].epic.id).toBe(computer.creates[0].epic.id);
    },
  );

  it("never creates again while the task cannot be looked up", async () => {
    vi.useFakeTimers();
    await loseTheAnswer();
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    computer.task = "unknown";

    const reason =
      "Could not check whether this task was already made. Try again later.";
    await expect(start(computer, request({ asked: "click" }))).resolves.toEqual(
      { status: "failed", reason },
    );
    // The failure keeps what it knew, so a further try is as careful.
    await expect(start(computer, request({ asked: "click" }))).resolves.toEqual(
      { status: "failed", reason },
    );
    expect(computer.creates).toHaveLength(1);
  });

  it("keeps knowing a create was sent when a later try fails early", async () => {
    vi.useFakeTimers();
    await loseTheAnswer();
    const sentAt = readTaskStart(REQUEST_ID)?.createSentAt;
    useProjectsStore.setState({ projects: [] });

    await start(computer, request({ asked: "click" }));

    expect(typeof sentAt).toBe("number");
    expect(readTaskStart(REQUEST_ID)?.createSentAt).toBe(sentAt);
  });
});

describe("a window closed mid-start", () => {
  it("takes the task as started when it is there", async () => {
    storeStarting(Date.now());
    computer.task = "exists";

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "started",
      filed: true,
    });
    expect(computer.creates).toHaveLength(0);
  });

  it("says so when it is not there, and leaves trying again to the person", async () => {
    vi.useFakeTimers();
    storeStarting(Date.now());
    computer.task = "confirmed-absent";

    const settled = start(computer, request({}));
    await vi.advanceTimersByTimeAsync(SETTLED_MS);

    await expect(settled).resolves.toEqual({
      status: "failed",
      reason: "Traycer closed while this task was starting.",
    });
    expect(computer.creates).toHaveLength(0);
    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(1);
  });

  it("does not look for a task when no create had been sent", async () => {
    storeStarting(null);
    computer.task = "exists";

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "failed",
    });
    expect(computer.creates).toHaveLength(0);
  });

  it("makes a person who asks at once wait for the create to settle", async () => {
    storeStarting(Date.now());
    computer.task = "confirmed-absent";

    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({
      status: "failed",
      reason:
        "An earlier attempt may still be running. Try again in a few minutes.",
    });
    expect(computer.creates).toHaveLength(0);
  });
});

describe("storage that refuses", () => {
  it.each([
    { write: "the first record", refuses: () => true },
    {
      write: "the record of the create",
      refuses: (value: string) => !value.includes('"createSentAt":null'),
    },
  ])("sends no create when it refuses $write", async ({ refuses }) => {
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => {
      if (key.includes("project-task-starts") && refuses(value)) {
        throw new DOMException("quota", "QuotaExceededError");
      }
      setItem(key, value);
    });

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "Traycer's storage on this device is full.",
    });
    expect(computer.creates).toHaveLength(0);
  });
});

interface Stopped {
  readonly name: string;
  readonly overrides: Partial<StartProjectTaskRequest>;
  readonly arrange: () => void;
  readonly reason: string;
}

describe("what stops a start before anything is sent", () => {
  it.each<Stopped>([
    {
      name: "no title",
      overrides: { title: " \n " },
      arrange: () => undefined,
      reason: "The request has no title.",
    },
    {
      name: "no brief",
      overrides: { brief: "  " },
      arrange: () => undefined,
      reason: "The request has no brief.",
    },
    {
      name: "a deleted project",
      overrides: { projectId: "gone" },
      arrange: () => undefined,
      reason: "The project no longer exists.",
    },
    {
      name: "an archived project",
      overrides: {},
      arrange: () => seedProject({ archived: true }),
      reason: "The project is archived.",
    },
    {
      name: "a full project",
      overrides: {},
      arrange: () => seedProject({ tasks: taskFixtures(2_000) }),
      reason: "The project has as many tasks as it can hold.",
    },
    {
      name: "nobody signed in",
      overrides: {},
      arrange: () =>
        useAuthStore.setState(useAuthStore.getInitialState(), true),
      reason: "Sign in to start a task.",
    },
  ])("$name", async ({ overrides, arrange, reason }) => {
    arrange();

    await expect(start(computer, request(overrides))).resolves.toEqual({
      status: "failed",
      reason,
    });
    expect(computer.creates).toHaveLength(0);
  });
});

describe("an account that changes during the create", () => {
  it("is uncertain, and remembered as sent", async () => {
    computer.create = () => {
      useAuthStore.setState(useAuthStore.getInitialState(), true);
      return Promise.resolve(CREATED);
    };

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "The account changed during the create.",
    });
    expect(typeof readTaskStart(REQUEST_ID)?.createSentAt).toBe("number");
  });
});

describe("the title", () => {
  it("is one short line, on the task, its chat and its filing", async () => {
    await start(computer, request({ title: `Add\n  the ${"x".repeat(300)}` }));

    const { request: sent, chat } = onlyCreate(computer);
    const title = `Add the ${"x".repeat(192)}`;
    expect(sent.epic.title).toBe(title);
    expect(chat.title).toBe(title);
    expect(
      selectProject(useProjectsStore.getState(), "project-a")?.tasks[0].title,
    ).toBe(title);
  });
});
