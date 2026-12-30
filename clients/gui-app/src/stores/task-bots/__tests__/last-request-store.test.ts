/**
 * What this device keeps of the person's requests: one entry per task, per
 * account, shared by every window and gone at sign-out.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { waitFor } from "@testing-library/react";
import { persistKey, STORE_KEYS } from "@/lib/persist";
import { forgetDeletedEpicRequests } from "@/lib/epics/deleted-epic-scope";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  LAST_REQUEST_MAX_CHARS,
  LAST_REQUEST_MAX_TASKS,
  requestExcerpt,
  useLastRequestStore,
  type LastRequest,
  type TaskRequests,
} from "@/stores/task-bots/last-request-store";

const STORAGE_KEY = persistKey(STORE_KEYS.taskLastRequests);
const VIEWER = "user-1";

function signIn(userId: string): void {
  useAuthStore.setState({
    status: "signed-in",
    namedRetirementAccountId: null,
    profile: { userId, userName: "Person", email: "person@example.com" },
  });
}

function request(text: string, at: number): LastRequest {
  return { chatId: "chat-1", hostId: "host-1", messageId: `m-${at}`, at, text };
}

function entry(
  text: string,
  recordedAt: number,
  startedWith: string | null,
): TaskRequests {
  return {
    request: request(text, recordedAt),
    startedWith,
    summary: null,
    recordedAt,
    note: null,
    noteAt: 0,
  };
}

function textOf(taskId: string): string | null {
  const { byTaskId } = useLastRequestStore.getState();
  return Object.hasOwn(byTaskId, taskId)
    ? (byTaskId[taskId].request?.text ?? null)
    : null;
}

/** Another window's write: storage changes, then this window hears of it. */
function otherWindowWrites(tasks: Record<string, unknown>): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ state: { byViewer: { [VIEWER]: tasks } }, version: 1 }),
  );
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: STORAGE_KEY,
      newValue: localStorage.getItem(STORAGE_KEY),
    }),
  );
}

beforeEach(() => {
  signIn(VIEWER);
  useLastRequestStore.setState({ byViewer: {}, byTaskId: {} });
  localStorage.clear();
});

afterEach(() => {
  useAuthStore.setState({
    status: "signed-out",
    profile: null,
    namedRetirementAccountId: null,
  });
  useLastRequestStore.setState({ byViewer: {}, byTaskId: {} });
  localStorage.clear();
});

describe("requestExcerpt", () => {
  it("puts the text on one line and marks where it was cut", () => {
    expect(requestExcerpt("  Fix\n\n the   export ")).toBe("Fix the export");
    const cut = requestExcerpt("a".repeat(LAST_REQUEST_MAX_CHARS + 1));
    expect(cut).toBe(`${"a".repeat(LAST_REQUEST_MAX_CHARS - 1)}…`);
  });

  it("never cuts an emoji in half", () => {
    const text = `${"a".repeat(LAST_REQUEST_MAX_CHARS - 2)}🎉 and more`;
    expect(requestExcerpt(text)).toBe(
      `${"a".repeat(LAST_REQUEST_MAX_CHARS - 2)}…`,
    );
  });
});

describe("the entries of one account", () => {
  it("survives a reload", async () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);
    useLastRequestStore.getState().setStartedWith("task", "Add export", 6);
    const stored = localStorage.getItem(STORAGE_KEY);
    useLastRequestStore.setState({ byViewer: {}, byTaskId: {} });
    localStorage.setItem(STORAGE_KEY, stored ?? "");

    await useLastRequestStore.persist.rehydrate();

    expect(useLastRequestStore.getState().byTaskId.task).toEqual(
      entry("Fix it", 5, "Add export"),
    );
  });

  it("does not write when nothing changed", () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);
    localStorage.removeItem(STORAGE_KEY);

    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 9);

    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("is hidden from another account and back when the first returns", () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);

    signIn("user-2");
    expect(textOf("task")).toBeNull();
    signIn(VIEWER);
    expect(textOf("task")).toBe("Fix it");
  });

  it("drops the tasks untouched for longest past the limit", () => {
    for (let index = 0; index <= LAST_REQUEST_MAX_TASKS; index += 1) {
      useLastRequestStore
        .getState()
        .setRequest(`task-${index}`, request("Fix it", index), index);
    }

    expect(textOf("task-0")).toBeNull();
    expect(textOf("task-1")).toBe("Fix it");
    expect(textOf(`task-${LAST_REQUEST_MAX_TASKS}`)).toBe("Fix it");
  });

  it("skips a stored entry it cannot read and keeps the rest", async () => {
    otherWindowWrites({
      broken: { request: 3 },
      good: entry("Fix it", 5, null),
    });

    await waitFor(() => {
      expect(textOf("good")).toBe("Fix it");
    });
    expect(useLastRequestStore.getState().byTaskId).not.toHaveProperty(
      "broken",
    );
  });
});

describe("the written summary", () => {
  it("loads an entry the 1.5 app saved, which has no note", async () => {
    const saved = {
      request: request("Fix it", 5),
      startedWith: "Add export",
      summary: { goal: "Export reports", request: "Fix", messageId: "m-5" },
      recordedAt: 5,
    };

    otherWindowWrites({ task: saved });

    await waitFor(() => {
      expect(textOf("task")).toBe("Fix it");
    });
    expect(useLastRequestStore.getState().byTaskId.task).toEqual({
      ...saved,
      note: null,
      noteAt: 0,
    });
  });

  it("is kept only for the request the task still has", () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);

    useLastRequestStore
      .getState()
      .setSummary(
        "task",
        { goal: "Export", request: "Older", messageId: "m-1" },
        6,
      );
    expect(useLastRequestStore.getState().byTaskId.task.summary).toBeNull();

    const current = { goal: "Export", request: "Fix", messageId: "m-5" };
    useLastRequestStore.getState().setSummary("task", current, 7);
    expect(useLastRequestStore.getState().byTaskId.task.summary).toEqual(
      current,
    );
  });

  it("goes with the deleted chat it was written from", () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);
    useLastRequestStore
      .getState()
      .setSummary(
        "task",
        { goal: "Export", request: "Fix", messageId: "m-5" },
        6,
      );

    useLastRequestStore.getState().forgetChat("task", "chat-1", 7);

    expect(useLastRequestStore.getState().byTaskId.task.request).toBeNull();
    expect(useLastRequestStore.getState().byTaskId.task.summary).toBeNull();
  });
});

describe("sign-out", () => {
  it("deletes the account's entries from this device", () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);

    useAuthStore.getState().setSignedOut();

    expect(textOf("task")).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).not.toContain("Fix it");
  });

  it("keeps them when a sign-in attempt fails", () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);

    useAuthStore.getState().setInteractiveAttemptFailed();
    signIn(VIEWER);

    expect(textOf("task")).toBe("Fix it");
  });
});

describe("deletion", () => {
  it("forgets a deleted task, whichever scope it was deleted in", () => {
    for (const taskId of ["account", "host", "kept"]) {
      useLastRequestStore
        .getState()
        .setRequest(taskId, request("Fix it", 5), 5);
    }

    forgetDeletedEpicRequests({
      accountWideIds: ["account"],
      hostScopedIds: ["host"],
      deletingHostId: "host-1",
    });

    expect(Object.keys(useLastRequestStore.getState().byTaskId)).toEqual([
      "kept",
    ]);
  });

  it("withdraws a deleted chat's request and keeps what the task started with", () => {
    useLastRequestStore.getState().setRequest("task", request("Fix it", 5), 5);
    useLastRequestStore.getState().setStartedWith("task", "Add export", 6);

    useLastRequestStore.getState().forgetChat("task", "another-chat", 7);
    expect(textOf("task")).toBe("Fix it");

    useLastRequestStore.getState().forgetChat("task", "chat-1", 8);
    expect(useLastRequestStore.getState().byTaskId.task).toEqual({
      request: null,
      startedWith: "Add export",
      summary: null,
      recordedAt: 8,
      note: null,
      noteAt: 0,
    });
  });
});

describe("two windows", () => {
  it("keeps a removed note removed over an older copy with a later request", async () => {
    const note = { goal: "Export reports", standing: null };
    useLastRequestStore.getState().setNote("task", note, 5);
    useLastRequestStore.getState().setNote("task", null, 9);

    otherWindowWrites({
      task: { ...entry("Later", 20, null), note, noteAt: 5 },
    });

    await waitFor(() => {
      expect(textOf("task")).toBe("Later");
    });
    expect(useLastRequestStore.getState().byTaskId.task.note).toBeNull();
  });

  it("keeps this window's later request over an older write, and stores it again", async () => {
    useLastRequestStore.getState().setRequest("task", request("Newer", 10), 10);

    otherWindowWrites({
      task: entry("Older", 5, "Add export"),
      witness: entry("Elsewhere", 1, null),
    });

    await waitFor(() => {
      expect(textOf("witness")).toBe("Elsewhere");
    });
    expect(useLastRequestStore.getState().byTaskId.task).toEqual(
      entry("Newer", 10, "Add export"),
    );
    expect(localStorage.getItem(STORAGE_KEY)).toContain("Newer");
  });

  it("takes another window's later write, though the message in it is older", async () => {
    useLastRequestStore
      .getState()
      .setRequest("task", request("Undone", 10), 10);

    otherWindowWrites({
      task: {
        request: request("Before", 3),
        startedWith: null,
        recordedAt: 12,
        note: null,
        noteAt: 0,
      },
    });

    await waitFor(() => {
      expect(textOf("task")).toBe("Before");
    });
  });
});
