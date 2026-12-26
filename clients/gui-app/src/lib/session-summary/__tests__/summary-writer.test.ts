/**
 * When a task's summary is written, and which answers are kept: one run at a
 * time, for the request the person last sent.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { mockLocalHostEntry } from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import { hostRpcRegistry, type HostRpcRegistry } from "@traycer/protocol/host";
import { createHostQueryInvalidator } from "@/lib/host/query-invalidator";
import { hostRpcSchedulingPolicy } from "@/lib/host-rpc-policy/host-method-policy-table";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  useLastRequestStore,
  type TaskSummary,
} from "@/stores/session-summary/last-request-store";
import { createSummaryWriter, type SummaryWriter } from "../summary-writer";

const TASK = "task-1";

interface ShellRun {
  readonly answer: (goal: string) => void;
  readonly fail: () => void;
}

function send(messageId: string, at: number): void {
  useLastRequestStore
    .getState()
    .setRequest(
      TASK,
      { chatId: "chat-1", hostId: "host-1", messageId, at, text: messageId },
      at,
    );
}

function shown(): TaskSummary | null {
  return useLastRequestStore.getState().byTaskId[TASK].summary;
}

function openWriter(): {
  readonly writer: SummaryWriter;
  readonly runs: ReadonlyArray<ShellRun>;
  readonly hostIds: ReadonlyArray<string>;
} {
  const runs: ShellRun[] = [];
  const hostIds: string[] = [];
  const result = {
    stderr: "",
    signal: null,
    timedOut: false,
    outputLimitExceeded: false,
    outputBytes: 0,
  };
  const spine = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    invalidator: createHostQueryInvalidator(new QueryClient()),
    schedulingPolicy: hostRpcSchedulingPolicy,
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => "summary-request",
      handlers: {
        "agent.getTranscript": () => ({ transcript: "A conversation" }),
        "host.resolveRepoPaths": () => ({
          paths: [],
          scratchDirectory: "/scratch",
        }),
        "host.oneOffShell.run": () =>
          new Promise((resolve) => {
            runs.push({
              answer: (goal) => {
                resolve({
                  ...result,
                  exitCode: 0,
                  stdout: JSON.stringify({ goal, request: "Fix it." }),
                });
              },
              fail: () => {
                resolve({ ...result, exitCode: 127, stdout: "not found" });
              },
            });
          }),
      },
    }),
    findHostById: () => mockLocalHostEntry,
  });
  spine.setRequestContext(
    createRequestContextFixture({ origin: "renderer", bearerToken: "token" }),
  );
  const client = spine.createRequester(mockLocalHostEntry);
  return {
    writer: createSummaryWriter((hostId) => {
      hostIds.push(hostId);
      return client;
    }),
    runs,
    hostIds,
  };
}

async function runCount(
  runs: ReadonlyArray<ShellRun>,
  count: number,
): Promise<void> {
  await waitFor(() => {
    expect(runs).toHaveLength(count);
  });
}

beforeEach(() => {
  useAuthStore.setState({
    status: "signed-in",
    signedOutCause: null,
    profile: {
      userId: "user-1",
      userName: "Person",
      email: "person@example.com",
    },
  });
  useLastRequestStore.setState({ byViewer: {}, byTaskId: {} });
  send("first", 1);
});

describe("the summary writer", () => {
  it("writes a request's summary once, on the computer its chat is on", async () => {
    const { writer, runs, hostIds } = openWriter();
    writer.writeMissing(TASK);
    writer.writeMissing(TASK);
    await runCount(runs, 1);
    runs[0].answer("Ship it.");
    await waitFor(() => {
      expect(shown()).toEqual({
        goal: "Ship it.",
        request: "Fix it.",
        messageId: "first",
      });
    });
    writer.writeMissing(TASK);
    expect(hostIds).toEqual(["host-1"]);
  });

  it("drops the answer for a request that was replaced, and writes the new one", async () => {
    const { writer, runs } = openWriter();
    writer.writeMissing(TASK);
    await runCount(runs, 1);
    send("second", 2);
    writer.writeMissing(TASK);
    runs[0].answer("Stale.");
    await runCount(runs, 2);
    expect(shown()).toBeNull();
    runs[1].answer("Ship it.");
    await waitFor(() => {
      expect(shown()?.messageId).toBe("second");
    });
  });

  it("does not repeat a failed run until the turn ends", async () => {
    const { writer, runs, hostIds } = openWriter();
    writer.writeMissing(TASK);
    await runCount(runs, 1);
    runs[0].fail();
    // A rewrite asked for during the run starts once the run has settled.
    writer.rewrite(TASK);
    await runCount(runs, 2);
    runs[1].fail();
    await Promise.resolve();
    writer.writeMissing(TASK);
    expect(hostIds).toHaveLength(2);
    expect(shown()).toBeNull();
  });

  it("starts nothing more once disposed", async () => {
    const { writer, runs } = openWriter();
    writer.writeMissing(TASK);
    await runCount(runs, 1);
    writer.dispose();
    runs[0].answer("Late.");
    writer.rewrite(TASK);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs).toHaveLength(1);
    expect(shown()).toBeNull();
  });
});
