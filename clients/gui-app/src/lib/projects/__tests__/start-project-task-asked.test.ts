/**
 * Who asks decides what may happen: only a click or the automatic start may
 * make a task, the latter only of a request with no record, and showing a
 * request (`look`) makes nothing of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startProjectTask } from "@/lib/projects/start-project-task";
import {
  readTaskStart,
  writeTaskStart,
  type ProjectTaskStart,
} from "@/stores/projects/project-task-starts-store";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import {
  ACCOUNT_ID,
  COMPUTER,
  fakeComputer,
  HOST_ID,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";

const REQUEST_ID = "main-chat:message-1:0";
/** The longest a look for an interrupted start waits. */
const POLL_MS = 61_000;

let computer: FakeComputer;

beforeEach(() => {
  resetStartTaskState();
  useInitialChatHandoffStore.getState().resetForTests();
  signIn();
  seedProject({});
  computer = fakeComputer();
  vi.useFakeTimers();
});

afterEach(() => {
  computer.queryClient.clear();
  vi.useRealTimers();
  useInitialChatHandoffStore.getState().resetForTests();
  resetStartTaskState();
});

function store(status: ProjectTaskStart, createSentAt: number | null): void {
  writeTaskStart(REQUEST_ID, {
    start: status,
    createSentAt,
    branchByPath: {},
    updatedAt: Date.now(),
  });
}

function started(filed: boolean): ProjectTaskStart {
  return {
    status: "started",
    accountId: ACCOUNT_ID,
    taskId: "task",
    chatId: "chat",
    hostId: HOST_ID,
    branches: [],
    filed,
    labels: [],
    unknownLabels: [],
    failedLabels: [],
    firstMessage: "confirmed",
  };
}

const UNSTARTED: ReadonlyArray<ProjectTaskStart> = [
  { status: "failed", reason: "No." },
  { status: "dismissed" },
  { status: "starting" },
];

async function ask(asked: "automatic" | "look") {
  const answer = start(computer, request({ asked }));
  await vi.advanceTimersByTimeAsync(POLL_MS);
  return answer;
}

describe("looking at a request with no record", () => {
  it("answers nothing, sends nothing and records nothing", async () => {
    await expect(ask("look")).resolves.toBeNull();

    expect(computer.requests()).toEqual([]);
    expect(computer.creates).toEqual([]);
    expect(readTaskStart(REQUEST_ID)).toBeNull();
  });
});

describe.each(["look", "automatic"] as const)(
  "a request asked as %s",
  (asked) => {
    it.each(
      UNSTARTED.flatMap((status) => [
        { status, sent: "no create sent", createSentAt: null },
        { status, sent: "a create sent long ago", createSentAt: 1 },
      ]),
    )(
      "never creates for a $status.status record with $sent",
      async ({ status, createSentAt }) => {
        store(status, createSentAt);

        await ask(asked);

        expect(computer.creates).toEqual([]);
      },
    );

    it.each([true, false])(
      "never creates for a started record (filed: %s)",
      async (filed) => {
        store(started(filed), null);

        await expect(ask(asked)).resolves.toMatchObject({ status: "started" });

        expect(computer.creates).toEqual([]);
        expect(computer.requests()).toEqual([]);
      },
    );

    it.each(UNSTARTED)(
      "adopts the task of a $status record that turns out to be there",
      async (status) => {
        store(status, 1);
        computer.task = "exists";

        await expect(ask(asked)).resolves.toMatchObject({ status: "started" });

        expect(readTaskStart(REQUEST_ID)?.start.status).toBe("started");
        expect(computer.creates).toEqual([]);
      },
    );
  },
);

describe("looking at a request that sent no create", () => {
  it.each([
    { status: "failed" as const, reason: "No." },
    { status: "dismissed" as const },
  ])("sends no request for a $status one", async (status) => {
    store(status, null);

    await expect(ask("look")).resolves.toEqual(status);

    expect(computer.requests()).toEqual([]);
  });
});

describe("a look while the computer cannot be reached", () => {
  it("still answers from the record", async () => {
    store(started(true), null);

    await expect(
      startProjectTask(request({ asked: "look" }), {
        client: null,
        createEpic: () => Promise.reject(new Error("must not be sent")),
        supplyFiles: () => Promise.reject(new Error("must not be sent")),
        queryClient: computer.queryClient,
        organization: null,
        computer: COMPUTER,
      }),
    ).resolves.toEqual(started(true));
  });
});

describe("a request whose record cannot be read", () => {
  beforeEach(() => {
    store({ status: "dismissed" }, null);
    const key = Object.keys(window.localStorage).find((name) =>
      name.includes(REQUEST_ID),
    );
    if (key === undefined) throw new Error("expected a stored record");
    window.localStorage.setItem(key, "{not json");
  });

  it("is never made automatically, and by a click only once found absent", async () => {
    computer.task = "unknown";

    await expect(ask("automatic")).resolves.toMatchObject({ status: "failed" });
    await start(computer, request({ asked: "click" }));
    expect(computer.creates).toEqual([]);

    computer.task = "confirmed-absent";
    await expect(
      start(computer, request({ asked: "click" })),
    ).resolves.toMatchObject({ status: "started" });
    expect(computer.creates).toHaveLength(1);
  });

  it("takes the task a look finds", async () => {
    computer.task = "exists";

    await expect(ask("look")).resolves.toMatchObject({ status: "started" });

    expect(computer.creates).toEqual([]);
  });
});
