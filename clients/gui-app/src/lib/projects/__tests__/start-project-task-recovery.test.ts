/**
 * A create whose outcome is not known: its task is looked for before the
 * request is reported failed or set aside, and no second one is made while it
 * may be there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostRequestAbortedError } from "@traycer-clients/shared/host-transport/host-messenger";
import {
  dismissProjectTaskStart,
  startProjectTask,
} from "@/lib/projects/start-project-task";
import {
  readTaskStart,
  writeTaskStart,
} from "@/stores/projects/project-task-starts-store";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import { taskFixtures } from "@/lib/projects/__tests__/project-fixtures";
import {
  COMPUTER,
  createError,
  CREATED,
  dismiss,
  fakeComputer,
  lostAnswer,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";

const REQUEST_ID = "main-chat:message-1:0";
const SETTLE_MS = 150_000;
const BOTH_POLLS_MS = 121_000;
const NOT_FOUND = "No answer came back, and the task was not found.";
const UNCHECKED =
  "Could not check whether this task was already made. Try again later.";

let computer: FakeComputer;

beforeEach(() => {
  resetStartTaskState();
  useInitialChatHandoffStore.getState().resetForTests();
  signIn();
  seedProject({});
  computer = fakeComputer();
});

afterEach(() => {
  computer.queryClient.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useInitialChatHandoffStore.getState().resetForTests();
  resetStartTaskState();
});

function handoffs() {
  return Object.values(useInitialChatHandoffStore.getState().handoffs);
}

/** The first attempt: its answer is lost and the task is not found. */
async function loseTheAnswer(error: Error): Promise<void> {
  vi.useFakeTimers();
  computer.create = () => Promise.reject(error);
  const first = start(computer, request({}));
  await vi.advanceTimersByTimeAsync(BOTH_POLLS_MS);
  await expect(first).resolves.toEqual({
    status: "failed",
    reason: NOT_FOUND,
  });
  computer.create = () => Promise.resolve(CREATED);
}

function storeStarting(): void {
  writeTaskStart(REQUEST_ID, {
    start: { status: "starting" },
    createSentAt: Date.now(),
    branchByPath: {},
    updatedAt: Date.now(),
  });
}

/** Services for a computer that cannot be reached. */
function unreachable() {
  return {
    client: null,
    queryClient: computer.queryClient,
    organization: computer.organization,
    computer: COMPUTER,
  };
}

function createSentAt(): number | null | undefined {
  return readTaskStart(REQUEST_ID)?.createSentAt;
}

describe("dismissing a request whose create may have been sent", () => {
  it("takes the task as started when it turns out to be there", async () => {
    await loseTheAnswer(lostAnswer());
    computer.task = "exists";

    await expect(dismiss(computer, request({}))).resolves.toMatchObject({
      status: "started",
      filed: true,
    });
    expect(readTaskStart(REQUEST_ID)?.start.status).toBe("started");
    expect(computer.creates).toHaveLength(1);
  });

  it("keeps looking on later calls when it could not look", async () => {
    await loseTheAnswer(lostAnswer());

    await expect(
      dismissProjectTaskStart(request({}), unreachable()),
    ).resolves.toEqual({ status: "dismissed" });
    expect(typeof createSentAt()).toBe("number");

    computer.task = "exists";
    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "started",
    });
    expect(computer.creates).toHaveLength(1);
  });

  it("forgets the create only once the task is absent after it settled", async () => {
    await loseTheAnswer(lostAnswer());

    await dismiss(computer, request({}));
    expect(typeof createSentAt()).toBe("number");

    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    computer.task = "unknown";
    await start(computer, request({}));
    expect(typeof createSentAt()).toBe("number");

    computer.task = "confirmed-absent";
    await expect(start(computer, request({ asked: "click" }))).resolves.toEqual(
      { status: "dismissed" },
    );
    expect(createSentAt()).toBeNull();
    expect(computer.creates).toHaveLength(1);
  });

  it("forgets the create of a failed request the same way", async () => {
    await loseTheAnswer(lostAnswer());

    await start(computer, request({}));
    expect(typeof createSentAt()).toBe("number");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: NOT_FOUND,
    });
    expect(createSentAt()).toBeNull();
  });
});

describe("an interrupted start on a computer that cannot be reached", () => {
  it("fails, and takes the task once the computer can be asked", async () => {
    storeStarting();

    await expect(
      startProjectTask(request({}), {
        ...unreachable(),
        createEpic: () => Promise.reject(new Error("must not be sent")),
        supplyFiles: () => Promise.reject(new Error("must not be sent")),
      }),
    ).resolves.toEqual({
      status: "failed",
      reason: `Traycer closed while this task was starting. ${COMPUTER} cannot be checked yet.`,
    });
    expect(typeof createSentAt()).toBe("number");

    computer.task = "exists";
    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "started",
    });
    expect(computer.creates).toHaveLength(0);
  });
});

describe("a create aborted while waiting for its answer", () => {
  function aborted(mayHaveDispatched: boolean): HostRequestAbortedError {
    return new HostRequestAbortedError({
      message: "aborted",
      requestId: "req-create",
      method: "epic.create",
      mayHaveDispatched,
    });
  }

  it("is unknown once it may have left, and keeps the re-send", async () => {
    await loseTheAnswer(aborted(true));

    expect(typeof createSentAt()).toBe("number");
    expect(handoffs()).toHaveLength(1);
  });

  it("is a failure when it never left, and drops the re-send", async () => {
    computer.create = () => Promise.reject(aborted(false));

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "The task could not be created.",
    });
    expect(createSentAt()).toBeNull();
    expect(handoffs()).toHaveLength(0);
  });
});

describe("the first message's re-send", () => {
  it("is armed before the create leaves, under the ids it sends", async () => {
    const armed: unknown[] = [];
    computer.create = () => {
      armed.push(...handoffs());
      return Promise.resolve(CREATED);
    };

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "started",
      firstMessage: "unconfirmed",
    });

    const sent = computer.creates[0].chat?.initialMessage;
    expect(armed).toEqual([
      expect.objectContaining({
        status: "pending",
        messageId: sent?.messageId,
        clientActionId: sent?.clientActionId,
        content: sent?.content,
      }),
    ]);
    expect(handoffs()).toHaveLength(1);
  });

  it("is confirmed at once when the computer says the turn began", async () => {
    computer.create = () =>
      Promise.resolve({ ...CREATED, initialTurnStarted: true });

    await expect(start(computer, request({}))).resolves.toMatchObject({
      firstMessage: "confirmed",
    });
    expect(handoffs()).toEqual([
      expect.objectContaining({ status: "sending" }),
    ]);
  });

  it.each([
    {
      name: "the create fails",
      create: () => Promise.reject(createError("No space left.")),
    },
    {
      name: "the computer refuses it",
      create: () =>
        Promise.resolve({
          ...CREATED,
          refusal: {
            kind: "local-store-unavailable" as const,
            message: "The local store is unavailable.",
            remedy: "Restart Traycer.",
          },
        }),
    },
  ])("is dropped when $name", async ({ create }) => {
    computer.create = create;

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "failed",
    });
    expect(handoffs()).toHaveLength(0);
  });

  it("is dropped when the create cannot be recorded", async () => {
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => {
      if (
        key.includes("project-task-starts") &&
        !value.includes('"createSentAt":null')
      ) {
        throw new DOMException("quota", "QuotaExceededError");
      }
      setItem(key, value);
    });

    await start(computer, request({}));

    expect(handoffs()).toHaveLength(0);
  });
});

describe("when a create was last possibly on its way", () => {
  it("is when the call gave up, and the wait is counted from there", async () => {
    const sentAt = Date.now();
    await loseTheAnswer(lostAnswer());
    const gaveUpAt = createSentAt() ?? 0;
    expect(gaveUpAt - sentAt).toBeGreaterThanOrEqual(120_000);

    vi.setSystemTime(gaveUpAt + SETTLE_MS - 1);
    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({
      reason:
        "An earlier attempt may still be running. Try again in a few minutes.",
    });
    expect(computer.creates).toHaveLength(1);

    vi.setSystemTime(gaveUpAt + SETTLE_MS);
    // The refused try did not move the time.
    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({ status: "started" });
  });
});

describe("a project that can take no new task", () => {
  it.each([
    { name: "archived", overrides: { archived: true } },
    { name: "full", overrides: { tasks: taskFixtures(2_000) } },
  ])("still shows the task that exists when $name", async ({ overrides }) => {
    await loseTheAnswer(lostAnswer());
    seedProject(overrides);
    computer.task = "exists";

    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(1);
  });
});

describe("a request this device has no record of", () => {
  it("is not created unasked while the task cannot be looked up", async () => {
    computer.task = "unknown";

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: UNCHECKED,
    });
    expect(computer.creates).toHaveLength(0);

    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(1);
  });

  it("is created when the person asks, though it cannot be looked up", async () => {
    computer.task = "unknown";

    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({ status: "started" });
  });
});
