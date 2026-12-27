import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readTaskStart,
  useProjectTaskStart,
  writeTaskStart,
  type ProjectTaskStart,
} from "@/stores/projects/project-task-starts-store";

function write(
  requestId: string,
  start: ProjectTaskStart,
  updatedAt: number,
): void {
  writeTaskStart(requestId, {
    start,
    createSentAt: null,
    branchByPath: {},
    updatedAt,
  });
}

function started(firstMessage: "unconfirmed" | "confirmed"): ProjectTaskStart {
  return {
    status: "started",
    accountId: "user-1",
    taskId: "task",
    chatId: "chat",
    hostId: "host",
    branches: [],
    filed: true,
    labels: [],
    unknownLabels: [],
    failedLabels: [],
    firstMessage,
  };
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("the record of requested starts", () => {
  it("keeps 500, dropping the longest untouched but never one starting", () => {
    write("running", { status: "starting" }, 0);
    for (let index = 1; index <= 501; index += 1) {
      write(`request-${String(index)}`, { status: "dismissed" }, index);
    }

    expect(window.localStorage.length).toBe(500);
    expect(readTaskStart("running")?.start).toEqual({ status: "starting" });
    expect(readTaskStart("request-1")).toBeNull();
    expect(readTaskStart("request-2")).toBeNull();
    expect(readTaskStart("request-3")).not.toBeNull();
    expect(readTaskStart("request-501")).not.toBeNull();
  });

  it("drops started requests before older failed or dismissed ones", () => {
    write("failed", { status: "failed", reason: "no" }, 1);
    write("dismissed", { status: "dismissed" }, 2);
    for (let index = 3; index <= 501; index += 1) {
      write(`request-${String(index)}`, started("confirmed"), index);
    }

    expect(window.localStorage.length).toBe(500);
    expect(readTaskStart("failed")).not.toBeNull();
    expect(readTaskStart("dismissed")).not.toBeNull();
    expect(readTaskStart("request-3")).toBeNull();
    expect(readTaskStart("request-4")).not.toBeNull();
  });

  it("reads a damaged entry as a failed start whose create may be out", () => {
    write("request", { status: "dismissed" }, 1);
    const [key] = [window.localStorage.key(0) ?? ""];
    window.localStorage.setItem(key, "{not json");

    expect(readTaskStart("request")).toMatchObject({
      start: { status: "failed" },
      createSentAt: 0,
    });
  });
});

describe("useProjectTaskStart", () => {
  it("follows this window's writes and another window's", () => {
    const { result } = renderHook(() => useProjectTaskStart("request"));
    expect(result.current).toBeNull();

    act(() => write("request", { status: "starting" }, 1));
    expect(result.current).toEqual({ status: "starting" });

    // As another window writes: storage changes, then the event arrives.
    const key = window.localStorage.key(0) ?? "";
    const stored = window.localStorage.getItem(key) ?? "";
    act(() => {
      window.localStorage.setItem(
        key,
        stored.replace('"starting"', '"dismissed"'),
      );
      window.dispatchEvent(new StorageEvent("storage", { key }));
    });
    expect(result.current).toEqual({ status: "dismissed" });
  });
});
