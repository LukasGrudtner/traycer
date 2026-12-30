import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { toast } from "sonner";
import { createStore } from "zustand/vanilla";
import { assistantTaskIdFor } from "@traycer/protocol/host/epic/assistant-task";
import type { OrganizationView } from "@traycer/protocol/host/organization/contracts";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import {
  taskLifecycleOf,
  useSetTaskLifecycle,
  useTaskLifecycle,
  type TaskLifecycle,
} from "@/hooks/organization/use-task-lifecycle";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useTaskMoveDialogStore } from "@/stores/task-move/task-move-dialog-store";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  REFUSED_MESSAGE,
  TEAM_ID,
  type OrganizationAccount,
} from "./organization-account-fixture";

/** The open task sessions, by task. */
const sessions = vi.hoisted(() => ({ handles: new Map<string, object>() }));
vi.mock("@/lib/registries/epic-session-registry", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/registries/epic-session-registry")
  >()),
  getOpenEpicRegistry: () => ({
    subscribe: () => () => undefined,
    peek: (epicId: string) => sessions.handles.get(epicId) ?? null,
  }),
  getEpicSessionHandleHostId: () => null,
  getEpicSessionHostId: () => null,
}));

const DONE = customLabel("l-done", "done", ACCOUNT_ID);
const GONE = customLabel("l-gone", "Dismissed", ACCOUNT_ID);
const FROZEN_MOVE = { moveId: "move-1", toName: "the team", line: "Moving" };

function viewWith(taskId: string, labels: LabelDefinition[]): OrganizationView {
  return {
    catalog: [],
    groups: { version: "0", groups: [], memberships: [] },
    appearances: [],
    taskLabels: { [taskId]: { labels: labels.map(applied), removed: [] } },
    ready: true,
    authenticationRequired: false,
    pending: [],
    failures: [],
  };
}

describe("taskLifecycleOf", () => {
  it.each([
    { name: " dOnE ", ownerId: ACCOUNT_ID, kind: "custom", state: "done" },
    {
      name: " disMISSED ",
      ownerId: ACCOUNT_ID,
      kind: "custom",
      state: "dismissed",
    },
    { name: "Done", ownerId: "someone-else", kind: "custom", state: "open" },
    {
      name: "Dismissed",
      ownerId: "someone-else",
      kind: "custom",
      state: "open",
    },
    { name: "Done", ownerId: ACCOUNT_ID, kind: "system", state: "open" },
    { name: "Done soon", ownerId: ACCOUNT_ID, kind: "custom", state: "open" },
    { name: "archived", ownerId: ACCOUNT_ID, kind: "custom", state: "open" },
  ] as const)(
    "reads a $kind label '$name' of $ownerId as $state",
    ({ name, ownerId, kind, state }) => {
      const label = { ...customLabel("l", name, ownerId), kind };

      expect(
        taskLifecycleOf(viewWith("task-1", [label]), ACCOUNT_ID, "task-1"),
      ).toBe(state);
    },
  );

  it("reads Dismissed when both labels are present", () => {
    expect(
      taskLifecycleOf(viewWith("task-1", [DONE, GONE]), ACCOUNT_ID, "task-1"),
    ).toBe("dismissed");
  });

  it("reads labels not loaded yet as open", () => {
    expect(taskLifecycleOf(undefined, ACCOUNT_ID, "task-1")).toBe("open");
    expect(
      taskLifecycleOf(viewWith("task-2", [DONE]), ACCOUNT_ID, "task-1"),
    ).toBe("open");
  });
});

function account(
  catalog: LabelDefinition[],
  labelsOfTask1: LabelDefinition[],
): OrganizationAccount {
  return createOrganizationAccount({
    catalog,
    taskLabels: { "task-1": labelsOfTask1.map(applied), "task-2": [] },
  });
}

/** The setter as a list would hold it, beside the state of two tasks. */
function mount(host: OrganizationAccount) {
  const { result, rerender, unmount } = renderHook(
    () => ({
      set: useSetTaskLifecycle(),
      first: useTaskLifecycle("task-1"),
      second: useTaskLifecycle("task-2"),
    }),
    { wrapper: host.Provider },
  );
  return {
    result,
    rerender,
    unmount,
    setLifecycle: async (taskId: string, next: TaskLifecycle) => {
      let accepted = false;
      await act(async () => {
        accepted = await result.current.set(taskId, next);
      });
      return accepted;
    },
  };
}

/** The host's next frame, which is what shows an accepted change. */
function frame(host: OrganizationAccount): void {
  act(() => {
    host.frame();
  });
}

function labelIdsHeld(host: OrganizationAccount, taskId: string): string[] {
  return host.held().taskLabels[taskId].labels.map((label) => label.labelId);
}

beforeEach(() => {
  sessions.handles.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const UNREADABLE_MESSAGE = "Couldn't read the task's labels. Try again.";
const ACCOUNT_CHANGED_MESSAGE =
  "Organization account changed. Reopen this control to try again.";
const HOST_CHANGED_MESSAGE =
  "Organization device changed. Reopen this control to try again.";

/** The text of every error shown from here on. */
function watchErrors(): () => readonly unknown[] {
  const error = vi.spyOn(toast, "error");
  return () => error.mock.calls.map(([text]) => text);
}

/** Holds back the host's answer to a read until it is told to give it. */
function holdRead(host: OrganizationAccount): () => void {
  let answer: () => void = () => undefined;
  host.state.readAnswer = new Promise<void>((resolve) => {
    answer = resolve;
  });
  return answer;
}

describe("useSetTaskLifecycle", () => {
  it.each([
    { from: DONE, next: "dismissed", attach: "l-gone", remove: "l-done" },
    { from: GONE, next: "done", attach: "l-done", remove: "l-gone" },
  ] as const)(
    "moves a task to $next in one request",
    async ({ from, next, attach, remove }) => {
      const host = account([DONE, GONE], [from]);
      const { result, setLifecycle } = mount(host);

      expect(await setLifecycle("task-1", next)).toBe(true);

      expect(host.state.sent).toEqual([
        {
          kind: "labels",
          taskId: "task-1",
          operations: [
            { operation: "attach", labelId: attach },
            { operation: "remove", ownerId: ACCOUNT_ID, labelId: remove },
          ],
        },
      ]);
      frame(host);
      await waitFor(() => {
        expect(result.current.first.state).toBe(next);
      });
    },
  );

  it("opens a task that has both labels in one request", async () => {
    const host = account([DONE, GONE], [DONE, GONE]);

    expect(await mount(host).setLifecycle("task-1", "open")).toBe(true);

    expect(host.state.sent).toEqual([
      {
        kind: "labels",
        taskId: "task-1",
        operations: [
          { operation: "remove", ownerId: ACCOUNT_ID, labelId: "l-done" },
          { operation: "remove", ownerId: ACCOUNT_ID, labelId: "l-gone" },
        ],
      },
    ]);
  });

  it("only removes the opposite label from a task that has both", async () => {
    const host = account([DONE, GONE], [DONE, GONE]);

    expect(await mount(host).setLifecycle("task-1", "done")).toBe(true);

    expect(host.state.sent).toEqual([
      {
        kind: "labels",
        taskId: "task-1",
        operations: [
          { operation: "remove", ownerId: ACCOUNT_ID, labelId: "l-gone" },
        ],
      },
    ]);
  });

  it.each([
    { state: "open", labels: [] },
    { state: "done", labels: [DONE] },
    { state: "dismissed", labels: [GONE] },
  ] as const)(
    "sends nothing for a task already $state",
    async ({ state, labels }) => {
      const host = account([DONE, GONE], [...labels]);

      expect(await mount(host).setLifecycle("task-1", state)).toBe(true);

      expect(host.state.sent).toEqual([]);
    },
  );

  it("removes every label that closes the task, and leaves others' and other labels", async () => {
    const again = customLabel("again", "DONE", ACCOUNT_ID);
    const theirs = customLabel("theirs", "Done", "someone-else");
    const archived = customLabel("archived", "archived", ACCOUNT_ID);
    const host = account([DONE, again], [DONE, again, theirs, archived]);
    const { result, setLifecycle } = mount(host);
    expect(result.current.first.state).toBe("done");

    expect(await setLifecycle("task-1", "open")).toBe(true);
    frame(host);

    await waitFor(() => {
      expect(result.current.first.state).toBe("open");
    });
    expect(labelIdsHeld(host, "task-1")).toEqual(["theirs", "archived"]);
  });

  it.each([
    { next: "done", name: "Done", color: "#81c995" },
    { next: "dismissed", name: "Dismissed", color: "#c4c7c5" },
  ] as const)(
    "creates the $name label on first use and reuses it after",
    async ({ next, name, color }) => {
      const host = account([], []);
      const { result, setLifecycle } = mount(host);

      expect(await setLifecycle("task-1", next)).toBe(true);
      expect(await setLifecycle("task-2", next)).toBe(true);

      expect(
        host.state.sent.flatMap((action) =>
          action.kind === "catalog" ? [action.command] : [],
        ),
      ).toEqual([
        {
          operation: "create",
          labelId: host.held().catalog[0].labelId,
          name,
          color,
        },
      ]);
      frame(host);
      await waitFor(() => {
        expect(result.current.first.state).toBe(next);
      });
      expect(result.current.second.state).toBe(next);
    },
  );

  it("creates one label for two tasks closed at once from different places", async () => {
    const host = account([], []);
    const { result } = mount(host);
    const elsewhere = mount(host).result;

    let accepted: readonly boolean[] = [];
    await act(async () => {
      accepted = await Promise.all([
        result.current.set("task-1", "done"),
        elsewhere.current.set("task-2", "done"),
      ]);
    });

    expect(accepted).toEqual([true, true]);
    expect(host.held().catalog).toHaveLength(1);
    frame(host);
    await waitFor(() => {
      expect(result.current.second.state).toBe("done");
    });
    expect(result.current.first.state).toBe("done");
  });

  it("attaches the account's own label matched without case, not another owner's", async () => {
    const theirs = customLabel("theirs", "Done", "someone-else");
    const mine = customLabel("mine", "done", ACCOUNT_ID);
    const host = account([theirs, mine], []);

    await mount(host).setLifecycle("task-1", "done");

    expect(host.state.sent).toEqual([
      {
        kind: "labels",
        taskId: "task-1",
        operations: [{ operation: "attach", labelId: "mine" }],
      },
    ]);
  });

  it("still creates the label and closes the task when the read fails", async () => {
    const host = account([], []);
    host.state.readFails = true;

    expect(await mount(host).setLifecycle("task-1", "done")).toBe(true);

    expect(host.held().taskLabels["task-1"].labels).toHaveLength(1);
  });

  it("reuses the label it created when attaching it was refused", async () => {
    const host = account([], []);
    host.state.refuses = (action) => action.kind === "labels";
    const { result, setLifecycle } = mount(host);

    expect(await setLifecycle("task-1", "done")).toBe(false);
    await waitFor(() => {
      expect(result.current.first.canChange).toBe(true);
    });

    host.state.refuses = () => false;
    expect(await setLifecycle("task-1", "done")).toBe(true);
    expect(host.held().catalog).toHaveLength(1);
  });

  it("leaves the task as it was when creating the label is refused", async () => {
    const host = account([DONE], [DONE]);
    host.state.refuses = (action) => action.kind === "catalog";
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("task-1", "dismissed")).toBe(false);

    expect(host.state.sent.map((action) => action.kind)).toEqual(["catalog"]);
    expect(labelIdsHeld(host, "task-1")).toEqual(["l-done"]);
    expect(errors()).toEqual([REFUSED_MESSAGE]);
  });

  it("answers false when the host refuses to reopen the task", async () => {
    const host = account([DONE], [DONE]);
    host.state.refuses = () => true;
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("task-1", "open")).toBe(false);

    expect(labelIdsHeld(host, "task-1")).toEqual(["l-done"]);
    // The command has said so already.
    expect(errors()).toEqual([REFUSED_MESSAGE]);
  });

  it("does nothing for a task whose change is still out, and takes another's", async () => {
    const host = account([DONE], []);
    let answer: () => void = () => undefined;
    host.state.answer = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { result, setLifecycle } = mount(host);
    let first: Promise<boolean> = Promise.resolve(false);
    let second: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = result.current.set("task-1", "done");
    });
    await waitFor(() => {
      expect(result.current.first.canChange).toBe(false);
    });
    expect(result.current.second.canChange).toBe(true);

    const errors = watchErrors();
    expect(await setLifecycle("task-1", "dismissed")).toBe(false);
    expect(errors()).toEqual([]);
    act(() => {
      second = result.current.set("task-2", "done");
    });
    await act(async () => {
      answer();
      await Promise.all([first, second]);
    });

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(
      host.state.sent.map(
        (action) => action.kind === "labels" && action.taskId,
      ),
    ).toEqual(["task-1", "task-2"]);
    await waitFor(() => {
      expect(result.current.first.canChange).toBe(true);
    });
  });

  it("sends nothing while an edit cannot be sent", async () => {
    const host = account([DONE], []);
    host.state.supported = false;
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("task-1", "done")).toBe(false);

    expect(host.state.sent).toEqual([]);
    expect(errors()).toEqual([]);
  });

  it("sends nothing before the labels are ready", async () => {
    const host = account([DONE], []);
    host.receive({ ...host.held(), ready: false });
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("task-1", "done")).toBe(false);

    expect(host.state.sent).toEqual([]);
    expect(errors()).toEqual([]);
  });

  it("does nothing without an organization", async () => {
    const queryClient = new QueryClient();
    const { result } = renderHook(() => useSetTaskLifecycle(), {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    expect(await result.current("task-1", "done")).toBe(false);
  });
});

describe("a change before the host's next frame", () => {
  it.each([
    { steps: ["done", "open"], left: [] },
    { steps: ["done", "dismissed"], left: ["l-gone"] },
    { steps: ["done", "open", "done"], left: ["l-done"] },
  ] as const)(
    "works from the labels the host has, through $steps",
    async ({ steps, left }) => {
      const host = account([DONE, GONE], []);
      const { setLifecycle } = mount(host);

      for (const next of steps) {
        expect(await setLifecycle("task-1", next)).toBe(true);
      }

      expect(host.view().taskLabels["task-1"].labels).toEqual([]);
      expect(labelIdsHeld(host, "task-1")).toEqual(left);
    },
  );

  it("sends nothing for a state the task got elsewhere", async () => {
    const host = account([DONE, GONE], []);
    host.holdUnseen("task-1", [applied(DONE)]);

    expect(await mount(host).setLifecycle("task-1", "done")).toBe(true);

    expect(host.state.sent).toEqual([]);
  });

  it("works from the view when the host cannot be read", async () => {
    const host = account([DONE, GONE], [DONE]);
    host.state.readFails = true;
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("task-1", "open")).toBe(true);

    expect(labelIdsHeld(host, "task-1")).toEqual([]);
    expect(errors()).toEqual([]);
  });

  it("is not reported open when the host cannot be read and the view shows nothing to remove", async () => {
    const host = account([DONE, GONE], []);
    host.holdUnseen("task-1", [applied(DONE)]);
    host.state.readFails = true;
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("task-1", "open")).toBe(false);

    expect(host.state.sent).toEqual([]);
    expect(errors()).toEqual([UNREADABLE_MESSAGE]);
  });

  it("works from the view when the host has not loaded its own yet", async () => {
    const host = account([DONE, GONE], [DONE]);
    host.state.answerUnready = true;

    expect(await mount(host).setLifecycle("task-1", "dismissed")).toBe(true);

    expect(host.state.sent).toEqual([
      {
        kind: "labels",
        taskId: "task-1",
        operations: [
          { operation: "attach", labelId: "l-gone" },
          { operation: "remove", ownerId: ACCOUNT_ID, labelId: "l-done" },
        ],
      },
    ]);
  });
});

describe("while a task's labels are being read", () => {
  it.each([
    {
      what: "account",
      change: (host: OrganizationAccount) => {
        host.signIn("user-2");
      },
      message: ACCOUNT_CHANGED_MESSAGE,
    },
    {
      what: "host",
      change: (host: OrganizationAccount) => {
        host.switchHost();
      },
      message: HOST_CHANGED_MESSAGE,
    },
  ])("a change of $what sends nothing, and says so", async (row) => {
    const host = account([DONE], [DONE]);
    const errors = watchErrors();
    const answer = holdRead(host);
    const { result, rerender } = mount(host);
    let outcome: Promise<boolean> = Promise.resolve(true);
    act(() => {
      outcome = result.current.set("task-1", "open");
    });
    await waitFor(() => {
      expect(host.state.reads).toHaveLength(1);
    });

    row.change(host);
    rerender();
    await act(async () => {
      answer();
      await outcome;
    });

    expect(await outcome).toBe(false);
    expect(host.state.sent).toEqual([]);
    expect(errors()).toEqual([row.message]);
  });

  it("a change waiting behind it does not run for an account signed in since", async () => {
    const host = account([DONE], []);
    const errors = watchErrors();
    const answer = holdRead(host);
    const { result, rerender } = mount(host);
    let outcomes: Promise<readonly boolean[]> = Promise.resolve([]);
    act(() => {
      outcomes = Promise.all([
        result.current.set("task-1", "done"),
        result.current.set("task-2", "done"),
      ]);
    });
    await waitFor(() => {
      expect(host.state.reads).toHaveLength(1);
    });

    host.signIn("user-2");
    rerender();
    await act(async () => {
      answer();
      await outcomes;
    });

    expect(await outcomes).toEqual([false, false]);
    expect(host.state.sent).toEqual([]);
    expect(host.state.reads).toEqual([["task-1"]]);
    expect(errors()).toEqual([
      ACCOUNT_CHANGED_MESSAGE,
      ACCOUNT_CHANGED_MESSAGE,
    ]);
  });

  it("the change goes on after the control that asked for it is gone", async () => {
    const host = account([DONE], [DONE]);
    const answer = holdRead(host);
    const { result, unmount } = mount(host);
    let outcome: Promise<boolean> = Promise.resolve(false);
    act(() => {
      outcome = result.current.set("task-1", "open");
    });
    await waitFor(() => {
      expect(host.state.reads).toHaveLength(1);
    });

    unmount();
    answer();

    expect(await outcome).toBe(true);
    expect(labelIdsHeld(host, "task-1")).toEqual([]);
  });
});

it("reports a command the app gave up on, once", async () => {
  const host = account([DONE], [DONE]);
  host.state.aborts = true;
  const errors = watchErrors();

  expect(await mount(host).setLifecycle("task-1", "open")).toBe(false);

  expect(errors()).toEqual(["Couldn't save organization changes."]);
});

describe("an account signed in while a command is out", () => {
  it.each([
    { how: "answered", aborts: false },
    { how: "given up on", aborts: true },
  ])("is reported once when the command is $how", async ({ aborts }) => {
    const host = account([DONE], [DONE]);
    host.state.aborts = aborts;
    let answer: () => void = () => undefined;
    host.state.answer = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const errors = watchErrors();
    const { result, rerender } = mount(host);
    let outcome: Promise<boolean> = Promise.resolve(true);
    act(() => {
      outcome = result.current.set("task-1", "open");
    });
    await waitFor(() => {
      expect(host.state.sent).toHaveLength(1);
    });

    host.signIn("user-2");
    rerender();
    await act(async () => {
      answer();
      await outcome;
    });

    expect(await outcome).toBe(false);
    expect(errors()).toEqual([ACCOUNT_CHANGED_MESSAGE]);
  });
});

describe("a task whose labels aren't in the view", () => {
  it.each([
    {
      next: "dismissed",
      operations: [
        { operation: "attach", labelId: "l-gone" },
        { operation: "remove", ownerId: ACCOUNT_ID, labelId: "l-done" },
      ],
    },
    {
      next: "open",
      operations: [
        { operation: "remove", ownerId: ACCOUNT_ID, labelId: "l-done" },
      ],
    },
  ] as const)(
    "is read first, so its label is removed on the way to $next",
    async ({ next, operations }) => {
      const host = account([DONE, GONE], []);
      host.holdUnseen("unseen", [applied(DONE)]);

      expect(await mount(host).setLifecycle("unseen", next)).toBe(true);

      expect(host.state.reads).toEqual([["unseen"]]);
      expect(host.state.sent).toEqual([
        { kind: "labels", taskId: "unseen", operations },
      ]);
    },
  );

  it("is still closed when they cannot be read", async () => {
    const host = account([DONE, GONE], []);
    host.holdUnseen("unseen", [applied(DONE)]);
    host.state.readFails = true;

    expect(await mount(host).setLifecycle("unseen", "dismissed")).toBe(true);

    expect(host.state.sent).toEqual([
      {
        kind: "labels",
        taskId: "unseen",
        operations: [{ operation: "attach", labelId: "l-gone" }],
      },
    ]);
  });

  it("is not reported open when they cannot be read, and says so once", async () => {
    const host = account([DONE, GONE], []);
    host.holdUnseen("unseen", [applied(DONE)]);
    host.state.readFails = true;
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("unseen", "open")).toBe(false);

    expect(host.state.sent).toEqual([]);
    expect(errors()).toEqual([UNREADABLE_MESSAGE]);
  });
});

describe("a task of a team", () => {
  const TEAM_DONE = customLabel("team-done", "Done", TEAM_ID);

  function teamAccount(catalog: LabelDefinition[]): OrganizationAccount {
    const host = account(catalog, []);
    host.moveToTeam("task-1");
    return host;
  }

  it("creates the label in the team's catalog, not the person's own", async () => {
    const host = teamAccount([DONE]);
    const { result, setLifecycle } = mount(host);

    expect(await setLifecycle("task-1", "done")).toBe(true);

    expect(host.state.sent[0]).toMatchObject({
      kind: "catalog",
      command: { operation: "create", name: "Done", ownerId: TEAM_ID },
    });
    frame(host);
    await waitFor(() => {
      expect(result.current.first.state).toBe("done");
    });
  });

  it("attaches the team's label rather than the person's own", async () => {
    const host = teamAccount([DONE, TEAM_DONE]);

    expect(await mount(host).setLifecycle("task-1", "done")).toBe(true);

    expect(host.state.sent).toEqual([
      {
        kind: "labels",
        taskId: "task-1",
        operations: [{ operation: "attach", labelId: "team-done" }],
      },
    ]);
  });

  it("is not marked on a host that cannot create a team's label, and says so", async () => {
    const host = teamAccount([]);
    host.state.createsTeamLabels = false;
    const errors = watchErrors();

    expect(await mount(host).setLifecycle("task-1", "done")).toBe(false);

    expect(host.state.sent).toEqual([]);
    expect(errors()).toEqual(["Update the host to mark this team task."]);
  });
});

describe("useTaskLifecycle", () => {
  it.each([
    { where: "the host cannot organize tasks", hostSupport: false },
    { where: "an edit cannot be sent right now", hostSupport: true },
  ])("cannot change a task where $where", ({ hostSupport }) => {
    const host = account([DONE], [DONE]);
    host.state.supported = false;
    host.state.hostSupport = hostSupport;

    expect(mount(host).result.current.first).toEqual({
      state: "done",
      markable: hostSupport,
      canChange: false,
      pending: false,
      loaded: true,
    });
  });

  it("is loaded, and only then known to be done, once the task's labels arrive", async () => {
    // The account's view arrives before a task's own labels.
    const host = createOrganizationAccount({ catalog: [DONE], taskLabels: {} });
    host.holdUnseen("task-1", [applied(DONE)]);
    const { result } = mount(host);
    expect(result.current.first).toMatchObject({
      state: "open",
      loaded: false,
    });

    act(() => {
      host.frame();
    });

    await waitFor(() => {
      expect(result.current.first).toMatchObject({
        state: "done",
        loaded: true,
      });
    });
  });

  it("can change a task once it is no longer local to this computer", async () => {
    const session = createStore(() => ({
      durabilityStatus: "local" as "local" | null,
    }));
    sessions.handles.set("task-1", { store: session });
    const { result } = mount(account([DONE], []));
    expect(result.current.first).toEqual({
      state: "open",
      markable: false,
      canChange: false,
      pending: false,
      loaded: true,
    });

    act(() => {
      session.setState({ durabilityStatus: null });
    });

    await waitFor(() => {
      expect(result.current.first).toEqual({
        state: "open",
        markable: true,
        canChange: true,
        pending: false,
        loaded: true,
      });
    });
  });

  it("cannot mark the signed-in person's assistant task", () => {
    const before = useAuthStore.getState().contextMetadata;
    onTestFinished(() => {
      useAuthStore.setState({ contextMetadata: before });
    });
    useAuthStore.setState({
      contextMetadata: { userId: ACCOUNT_ID, username: ACCOUNT_ID },
    });
    const host = account([DONE], []);

    const { result } = renderHook(
      () => useTaskLifecycle(assistantTaskIdFor(ACCOUNT_ID)),
      { wrapper: host.Provider },
    );

    expect(result.current).toMatchObject({
      markable: false,
      canChange: false,
    });
  });

  it("cannot change a task while it is being moved", () => {
    const before = useTaskMoveDialogStore.getState().frozenTasks;
    onTestFinished(() => {
      useTaskMoveDialogStore.setState({ frozenTasks: before });
    });
    useTaskMoveDialogStore.setState({
      frozenTasks: new Map([["task-1", FROZEN_MOVE]]),
    });

    expect(mount(account([DONE], [])).result.current.first).toMatchObject({
      markable: true,
      canChange: false,
    });
  });
});
