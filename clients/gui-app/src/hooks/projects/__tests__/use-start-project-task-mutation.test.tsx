/**
 * The hooks that start and dismiss a task, with the real create mutation and
 * stores. Only the computer's RPC transport and the host lookups are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { HostRequestAbortedError } from "@traycer/protocol/host-transport/remote/rpc-types";

const hostClient = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => hostClient.value,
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

import {
  useEpicCreateForClient,
  useEpicCreateForSelfReportingCaller,
} from "@/hooks/epic/use-epic-create-mutation";
import {
  useDismissProjectTaskStartMutation,
  useStartProjectTaskMutation,
  type ProjectTaskAsk,
} from "@/hooks/projects/use-start-project-task-mutation";
import {
  CREATED,
  fakeComputer,
  HOST_ID,
  lostAnswer,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import { readTaskStart } from "@/stores/projects/project-task-starts-store";

const REQUEST_ID = "main-chat:message-1:0";
/** Both waits for a task whose answer was lost. */
const BOTH_POLLS_MS = 121_000;

let computer: FakeComputer;

beforeEach(() => {
  resetStartTaskState();
  useInitialChatHandoffStore.getState().resetForTests();
  signIn();
  seedProject({});
  computer = fakeComputer();
  hostClient.value = computer.client;
});

afterEach(() => {
  cleanup();
  computer.queryClient.clear();
  hostClient.value = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  useInitialChatHandoffStore.getState().resetForTests();
  resetStartTaskState();
});

function wrapper(props: { readonly children: ReactNode }): ReactNode {
  return (
    <QueryClientProvider client={computer.queryClient}>
      {props.children}
    </QueryClientProvider>
  );
}

const MAIN_CHAT = {
  projectId: "project-a",
  mainChat: { taskId: "main-task", chatId: "main-chat", hostId: HOST_ID },
};

function ask(): ProjectTaskAsk {
  return request({ asked: "click" });
}

function renderStart() {
  return renderHook(() => useStartProjectTaskMutation(MAIN_CHAT), { wrapper })
    .result;
}

function handoffs() {
  return Object.values(useInitialChatHandoffStore.getState().handoffs);
}

describe("useStartProjectTaskMutation", () => {
  it("starts the task and arms the re-send while the turn is not seen", async () => {
    computer.create = () =>
      Promise.resolve({ ...CREATED, initialTurnStarted: false });
    const hook = renderStart();

    await act(async () => {
      await expect(hook.current.mutateAsync(ask())).resolves.toMatchObject({
        status: "started",
        firstMessage: "unconfirmed",
      });
    });

    expect(computer.creates).toHaveLength(1);
    expect(handoffs()).toEqual([
      expect.objectContaining({
        status: "pending",
        messageId: computer.creates[0].chat?.initialMessage?.messageId,
      }),
    ]);
  });

  it("fails with a refusal's message and drops the re-send", async () => {
    computer.create = () =>
      Promise.resolve({
        ...CREATED,
        refusal: {
          kind: "local-store-unavailable",
          message: "The local store is unavailable.",
          remedy: "Restart Traycer.",
        },
      });
    const hook = renderStart();

    await act(async () => {
      await expect(hook.current.mutateAsync(ask())).resolves.toEqual({
        status: "failed",
        reason: "The local store is unavailable.",
      });
    });

    expect(handoffs()).toEqual([]);
  });

  it("takes a task found after a lost answer, with no create notice", async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(toast, "error");
    computer.create = () => {
      computer.task = "exists";
      return Promise.reject(lostAnswer());
    };
    const hook = renderStart();

    await act(async () => {
      const started = hook.current.mutateAsync(ask());
      await vi.advanceTimersByTimeAsync(BOTH_POLLS_MS);
      await expect(started).resolves.toMatchObject({ status: "started" });
    });

    expect(error).not.toHaveBeenCalled();
  });
});

describe("a lost answer for a task that is not found", () => {
  it.each([
    {
      caller: "a caller that reports for itself",
      useCreate: useEpicCreateForSelfReportingCaller,
      notices: 0,
    },
    {
      caller: "any other caller",
      useCreate: useEpicCreateForClient,
      notices: 1,
    },
  ])("raises $notices notice for $caller", async ({ useCreate, notices }) => {
    vi.useFakeTimers();
    const error = vi.spyOn(toast, "error");
    computer.create = () => Promise.reject(lostAnswer());
    const hook = renderHook(() => useCreate(computer.client), {
      wrapper,
    }).result;
    const sent = await sampleCreate();

    await act(async () => {
      const created = hook.current.mutateAsync(sent);
      const rejected = expect(created).rejects.toThrow("no answer");
      await vi.advanceTimersByTimeAsync(BOTH_POLLS_MS);
      await rejected;
    });

    expect(error).toHaveBeenCalledTimes(notices);
  });
});

describe("a dispatched create that is aborted", () => {
  it("raises no notice for a caller that reports for itself", async () => {
    const notices = [
      vi.spyOn(toast, "error"),
      vi.spyOn(toast, "warning"),
      vi.spyOn(toast, "info"),
      vi.spyOn(toast, "message"),
    ];
    computer.create = () =>
      Promise.reject(
        new HostRequestAbortedError({
          message: "aborted",
          requestId: "req-create",
          method: "epic.create",
          mayHaveDispatched: true,
        }),
      );
    const hook = renderHook(
      () => useEpicCreateForSelfReportingCaller(computer.client),
      { wrapper },
    ).result;
    const sent = await sampleCreate();

    await act(async () => {
      await expect(hook.current.mutateAsync(sent)).rejects.toBeInstanceOf(
        HostRequestAbortedError,
      );
    });

    for (const notice of notices) expect(notice).not.toHaveBeenCalled();
  });
});

/** A create as `startProjectTask` builds it. */
async function sampleCreate() {
  const other = fakeComputer();
  await start(other, request({ blockIndex: 1 }));
  other.queryClient.clear();
  return other.creates[0];
}

describe("useDismissProjectTaskStartMutation", () => {
  it("sets the request aside on this device", async () => {
    const hook = renderHook(
      () => useDismissProjectTaskStartMutation(MAIN_CHAT),
      { wrapper },
    ).result;

    await act(async () => {
      await expect(hook.current.mutateAsync(ask())).resolves.toEqual({
        status: "dismissed",
      });
    });

    expect(readTaskStart(REQUEST_ID)?.start).toEqual({ status: "dismissed" });
    expect(computer.creates).toHaveLength(0);
  });
});
