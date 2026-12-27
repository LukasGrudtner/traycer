import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { recordNegotiatedHostMethods } from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import { mockLocalHostEntry } from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import { createStore } from "zustand/vanilla";
import type { OrganizationView } from "@traycer/protocol/host/organization/contracts";
import {
  isTaskDone,
  useTaskDone,
  type TaskDone,
} from "@/hooks/organization/use-task-done";
import { installTabSyncCoordinator } from "@/lib/tab-sync/tab-sync-coordinator";
import { useTabRecoveryHistory } from "@/lib/tab-recovery/history";
import * as TabNav from "@/lib/tab-navigation";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { useTabsStore } from "@/stores/tabs/store";
import { tabItemId } from "@/stores/tabs/layout";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "./organization-account-fixture";

installTabSyncCoordinator({ readyPromise: Promise.resolve() });

const router = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({
    state: {
      location: {
        get pathname() {
          return router.pathname;
        },
      },
    },
  }),
  useRouterState: () => router.pathname,
}));

vi.mock("@/providers/windows-bridge-context", () => ({
  useWindowsBridge: () => null,
}));

/** The open task sessions, by task, and the tasks holding unsynced edits. */
const sessions = vi.hoisted(() => ({
  handles: new Map<string, object>(),
  unsynced: new Set<string>(),
}));
vi.mock("@/lib/registries/epic-session-registry", () => ({
  epicHasUnsyncedEdits: (epicId: string) => sessions.unsynced.has(epicId),
  releaseOpenEpicSessionIfUnused: () => undefined,
  getOpenEpicRegistry: () => ({
    subscribe: () => () => undefined,
    peek: (epicId: string) => sessions.handles.get(epicId) ?? null,
  }),
  getEpicSessionHandleHostId: () => null,
  getEpicSessionHostId: () => null,
}));

const DONE = customLabel("done-label", "Done", ACCOUNT_ID);

function view(labels: OrganizationView["taskLabels"]): OrganizationView {
  return {
    catalog: [],
    groups: { version: "0", groups: [], memberships: [] },
    appearances: [],
    taskLabels: labels,
    ready: true,
    authenticationRequired: false,
    pending: [],
    failures: [],
  };
}

describe("isTaskDone", () => {
  it.each([
    { name: " dOnE ", ownerId: ACCOUNT_ID, kind: "custom", done: true },
    { name: "Done", ownerId: "someone-else", kind: "custom", done: false },
    { name: "Done", ownerId: ACCOUNT_ID, kind: "system", done: false },
    { name: "Done soon", ownerId: ACCOUNT_ID, kind: "custom", done: false },
  ] as const)(
    "reads a $kind label '$name' of $ownerId as done: $done",
    ({ name, ownerId, kind, done }) => {
      const label = { ...applied(customLabel("l", name, ownerId)), kind };

      expect(
        isTaskDone(
          view({ task: { labels: [label], removed: [] } }),
          ACCOUNT_ID,
          "task",
        ),
      ).toBe(done);
    },
  );

  it("reads labels not loaded yet as not done", () => {
    expect(isTaskDone(undefined, ACCOUNT_ID, "task")).toBe(false);
    expect(isTaskDone(view({}), ACCOUNT_ID, "task")).toBe(false);
  });
});

/** Two tasks open, the first on screen. */
function openTabs() {
  const first = useEpicCanvasStore.getState().openEpicTab("epic-a", "Alpha");
  const second = useEpicCanvasStore.getState().openEpicTab("epic-b", "Beta");
  const refs = [first, second].map((id) => ({ kind: "epic" as const, id }));
  useTabsStore.setState({
    version: 2,
    items: refs.map((ref) => ({
      kind: "tab" as const,
      id: tabItemId(ref),
      ref,
    })),
    activeItemId: tabItemId(refs[0]),
    stripOrder: refs,
    systemTabs: { history: null, settings: null },
  });
  router.pathname = `/epics/epic-a/${first}`;
  return { first, second };
}

/**
 * Four tabs, two of them on one task: `beta`, `alpha`, `alpha`'s second tab,
 * `gamma`.
 */
function openTwoTabsOnOneTask() {
  const canvas = useEpicCanvasStore.getState();
  const beta = canvas.openEpicTab("epic-b", "Beta");
  const alpha = canvas.openEpicTab("epic-a", "Alpha");
  const gamma = canvas.openEpicTab("epic-c", "Gamma");
  const copy = useEpicCanvasStore.getState().duplicateTab(alpha);
  if (copy === null) throw new Error("expected a second tab");
  const refs = [beta, alpha, copy, gamma].map((id) => ({
    kind: "epic" as const,
    id,
  }));
  useTabsStore.setState({
    version: 2,
    items: refs.map((ref) => ({
      kind: "tab" as const,
      id: tabItemId(ref),
      ref,
    })),
    activeItemId: tabItemId(refs[1]),
    stripOrder: refs,
    systemTabs: { history: null, settings: null },
  });
  return { beta, alpha, copy, gamma };
}

function openTaskIds(): ReadonlyArray<string> {
  const { tabsById } = useEpicCanvasStore.getState();
  return useTabsStore
    .getState()
    .stripOrder.flatMap((ref) => tabsById[ref.id]?.epicId ?? []);
}

function account() {
  return createOrganizationAccount({ catalog: [], taskLabels: {} });
}

type Account = OrganizationAccount;

function mark(host: Account, taskId: string) {
  return renderHook(() => useTaskDone(taskId), { wrapper: host.Provider });
}

interface Marking {
  readonly result: { readonly current: TaskDone };
}

/** The host's next frame, which is what shows an accepted change. */
function frame(host: Account): void {
  act(() => {
    host.frame();
  });
}

async function setDone(hook: Marking, done: boolean): Promise<boolean> {
  let accepted = false;
  await act(async () => {
    accepted = await hook.result.current.setDone(done);
  });
  return accepted;
}

beforeEach(() => {
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  useLandingDraftStore.setState({ drafts: [], activeDraftId: null });
  useTabsStore.setState({
    stripOrder: [],
    systemTabs: { history: null, settings: null },
  });
  useTabRecoveryHistory.setState({ entries: [], ready: true });
  sessions.handles.clear();
  sessions.unsynced.clear();
  router.pathname = "/";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useTaskDone", () => {
  it("creates the Done label on first use and reuses it after", async () => {
    const host = account();
    const first = mark(host, "epic-a");
    const second = mark(host, "epic-b");

    expect(await setDone(first, true)).toBe(true);
    expect(await setDone(second, true)).toBe(true);

    expect(host.held().catalog.map((label) => label.name)).toEqual(["Done"]);
    frame(host);
    await waitFor(() => {
      expect(first.result.current.done).toBe(true);
    });
    await waitFor(() => {
      expect(second.result.current.done).toBe(true);
    });
  });

  it("marks the task on a host that cannot be read from", async () => {
    const host = account();
    recordNegotiatedHostMethods(mockLocalHostEntry.hostId, [
      "organization.command",
    ]);
    const hook = mark(host, "epic-a");

    expect(await setDone(hook, true)).toBe(true);

    expect(host.state.sent.map((action) => action.kind)).toEqual([
      "catalog",
      "labels",
    ]);
    expect(host.view().catalog).toEqual([]);
  });

  it("creates one label for two tasks marked at once", async () => {
    const host = account();
    const first = mark(host, "epic-a");
    const second = mark(host, "epic-b");

    await act(async () => {
      await Promise.all([
        first.result.current.setDone(true),
        second.result.current.setDone(true),
      ]);
    });

    expect(host.held().catalog).toHaveLength(1);
    frame(host);
    await waitFor(() => {
      expect(second.result.current.done).toBe(true);
    });
  });

  it("attaches the account's own label matched without case, not another owner's", async () => {
    const theirs = customLabel("theirs", "Done", "someone-else");
    const mine = customLabel("mine", "done", ACCOUNT_ID);
    const host = createOrganizationAccount({
      catalog: [theirs, mine],
      taskLabels: {},
    });

    await setDone(mark(host, "epic-a"), true);

    expect(host.state.sent).toEqual([
      {
        kind: "labels",
        taskId: "epic-a",
        operations: [{ operation: "attach", labelId: "mine" }],
      },
    ]);
  });

  it("reuses the label it created when attaching it was refused", async () => {
    const host = account();
    openTabs();
    host.state.refuses = (action) => action.kind === "labels";
    const hook = mark(host, "epic-a");

    expect(await setDone(hook, true)).toBe(false);
    await waitFor(() => {
      expect(hook.result.current.canChange).toBe(true);
    });
    expect(openTaskIds()).toEqual(["epic-a", "epic-b"]);

    host.state.refuses = () => false;
    expect(await setDone(hook, true)).toBe(true);
    expect(host.held().catalog).toHaveLength(1);
  });

  it("still marks the task and closes its tab when the catalog read fails", async () => {
    const host = account();
    openTabs();
    host.state.readFails = true;

    expect(await setDone(mark(host, "epic-a"), true)).toBe(true);

    expect(host.held().taskLabels["epic-a"].labels).toHaveLength(1);
    expect(openTaskIds()).toEqual(["epic-b"]);
  });

  it("removes every label that makes the task done, and leaves tabs and others' labels", async () => {
    const again = customLabel("again", "DONE", ACCOUNT_ID);
    const theirs = customLabel("theirs", "Done", "someone-else");
    const host = createOrganizationAccount({
      catalog: [DONE, again],
      taskLabels: {
        "epic-a": [applied(DONE), applied(again), applied(theirs)],
      },
    });
    openTabs();
    const hook = mark(host, "epic-a");
    await waitFor(() => {
      expect(hook.result.current.done).toBe(true);
    });

    expect(await setDone(hook, false)).toBe(true);
    frame(host);

    await waitFor(() => {
      expect(hook.result.current.done).toBe(false);
    });
    expect(
      host.held().taskLabels["epic-a"].labels.map((label) => label.labelId),
    ).toEqual(["theirs"]);
    expect(openTaskIds()).toEqual(["epic-a", "epic-b"]);
  });

  it("closes the task's tab only once the host accepts, moving to the neighbour", async () => {
    const host = account();
    const { second } = openTabs();
    const navigate = vi
      .spyOn(TabNav, "navigateToTabIntent")
      .mockImplementation(() => undefined);
    let accept: () => void = () => undefined;
    host.state.answer = new Promise<void>((resolve) => {
      accept = resolve;
    });
    const hook = mark(host, "epic-a");
    let outcome: Promise<boolean> = Promise.resolve(false);
    act(() => {
      outcome = hook.result.current.setDone(true);
    });
    await waitFor(() => {
      expect(host.state.sent).toHaveLength(1);
    });
    expect(openTaskIds()).toEqual(["epic-a", "epic-b"]);
    // A second call while the first is out does nothing.
    await waitFor(() => {
      expect(hook.result.current.canChange).toBe(false);
    });
    expect(await setDone(hook, true)).toBe(false);

    await act(async () => {
      accept();
      await outcome;
    });

    expect(await outcome).toBe(true);
    expect(openTaskIds()).toEqual(["epic-b"]);
    // A single close, so reopening brings the tab back to the front.
    expect(useTabRecoveryHistory.getState().entries).toMatchObject([
      { bulk: false },
    ]);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0][1]).toMatchObject({ tabId: second });
  });

  it.each([
    { where: "one of them on screen", onScreen: "alpha" as const },
    { where: "neither on screen", onScreen: "beta" as const },
  ])(
    "closes both of a task's tabs as one reopen entry, with $where",
    async ({ onScreen }) => {
      const host = account();
      const tabs = openTwoTabsOnOneTask();
      const task = onScreen === "alpha" ? "epic-a" : "epic-b";
      router.pathname = `/epics/${task}/${tabs[onScreen]}`;
      const navigate = vi
        .spyOn(TabNav, "navigateToTabIntent")
        .mockImplementation(() => undefined);

      expect(await setDone(mark(host, "epic-a"), true)).toBe(true);

      expect(openTaskIds()).toEqual(["epic-b", "epic-c"]);
      expect(
        useTabRecoveryHistory.getState().entries.map((entry) => entry.items),
      ).toEqual([[expect.anything(), expect.anything()]]);
      // Focus moves only off a tab on screen, to the one beside it.
      expect(navigate.mock.calls.map(([, intent]) => intent)).toEqual(
        onScreen === "alpha"
          ? [expect.objectContaining({ tabId: tabs.beta })]
          : [],
      );
    },
  );

  it("keeps a tab with unsynced edits open, says so, and still marks the task", async () => {
    const host = account();
    openTabs();
    sessions.unsynced.add("epic-a");
    const warning = vi.spyOn(toast, "warning");
    const hook = mark(host, "epic-a");

    expect(await setDone(hook, true)).toBe(true);

    expect(openTaskIds()).toEqual(["epic-a", "epic-b"]);
    frame(host);
    await waitFor(() => {
      expect(hook.result.current.done).toBe(true);
    });
    expect(warning.mock.calls.map(([text]) => text)).toEqual([
      'Kept "Alpha" open with unsynced edits',
    ]);
  });

  it.each([
    { where: "the host cannot organize tasks", hostSupport: false },
    { where: "an edit cannot be sent right now", hostSupport: true },
  ])("sends nothing where $where", async ({ hostSupport }) => {
    const host = account();
    host.state.supported = false;
    host.state.hostSupport = hostSupport;
    const hook = mark(host, "epic-a");

    expect(hook.result.current.markable).toBe(hostSupport);
    expect(hook.result.current.canChange).toBe(false);
    expect(await setDone(hook, true)).toBe(false);
    expect(host.state.sent).toEqual([]);
  });

  it("marks a task once it is no longer local to this computer", async () => {
    const session = createStore(() => ({
      durabilityStatus: "local" as "local" | null,
    }));
    sessions.handles.set("epic-a", { store: session });
    const host = account();
    const hook = mark(host, "epic-a");
    expect(hook.result.current.markable).toBe(false);
    expect(await setDone(hook, true)).toBe(false);
    expect(host.state.sent).toEqual([]);

    act(() => {
      session.setState({ durabilityStatus: null });
    });

    await waitFor(() => {
      expect(hook.result.current.canChange).toBe(true);
    });
    expect(await setDone(hook, true)).toBe(true);
    frame(host);
    await waitFor(() => {
      expect(hook.result.current.done).toBe(true);
    });
  });
});
