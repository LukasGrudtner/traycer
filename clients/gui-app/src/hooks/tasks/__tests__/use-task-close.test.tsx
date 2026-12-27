import type { ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import { TabNavigationRouteBridge } from "@/components/layout/bridges/tab-navigation-route-bridge";
import type { BatchDeleteEpicVariables } from "@/hooks/epic/use-epic-batch-delete-mutation";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";
import { useTaskClose } from "@/hooks/tasks/use-task-close";
import { epicMutationKeys } from "@/lib/query-keys";
import { getOpenEpicRegistry } from "@/lib/registries/epic-session-registry";
import { epicPathname } from "@/lib/routes";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";
import { useTabRecoveryHistory } from "@/lib/tab-recovery/history";
import {
  __resetTabSyncCoordinatorForTesting,
  installTabSyncCoordinator,
} from "@/lib/tab-sync/tab-sync-coordinator";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { openStoreForTest } from "@/stores/epics/open-epic/test-support/open-store-for-test";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { tabItemId } from "@/stores/tabs/layout";
import { useTabsStore } from "@/stores/tabs/store";
import type { TabRef } from "@/stores/tabs/types";

const DONE = customLabel("l-done", "Done", ACCOUNT_ID);
const DISMISSED = customLabel("l-gone", "Dismissed", ACCOUNT_ID);

function newRouter() {
  const root = createRootRoute();
  const created = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "$" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  // What the mounted app does: a new history entry becomes the location.
  created.history.subscribe(() => void created.load());
  return created;
}
let router = newRouter();

function goTo(pathname: string): Promise<void> {
  return act(() => router.navigate({ to: pathname }));
}

/** Puts these tabs in the strip, in this order, with the first in front. */
function showTabs(refs: TabRef[]): void {
  useTabsStore.setState({
    version: 2,
    items: refs.map((ref) => ({ kind: "tab", id: tabItemId(ref), ref })),
    activeItemId: tabItemId(refs[0]),
    stripOrder: refs,
    systemTabs: { history: null, settings: null },
  });
}

/** Two tabs on "task", behind one on another task. Returns the first. */
async function openTaskTabs(): Promise<string> {
  const canvas = useEpicCanvasStore.getState();
  const other = canvas.openEpicTab("other", "Other");
  const first = canvas.openEpicTab("task", "Alpha");
  const second = useEpicCanvasStore.getState().duplicateTab(first);
  if (second === null) throw new Error("expected a second tab");
  showTabs([other, first, second].map((id) => ({ kind: "epic", id })));
  await goTo(epicPathname({ epicId: "other", tabId: other }));
  return first;
}

/** Only a tab on another task. */
async function openOtherTab(): Promise<void> {
  const id = useEpicCanvasStore.getState().openEpicTab("other", "Other");
  showTabs([{ kind: "epic", id }]);
  await goTo(epicPathname({ epicId: "other", tabId: id }));
}

/** One tab on "task", behind one on another task. Returns the task's tab. */
async function openTaskTab(): Promise<string> {
  const canvas = useEpicCanvasStore.getState();
  const other = canvas.openEpicTab("other", "Other");
  const task = canvas.openEpicTab("task", "Alpha");
  showTabs([other, task].map((id) => ({ kind: "epic", id })));
  await goTo(epicPathname({ epicId: "other", tabId: other }));
  return task;
}

/** Opens "task" as one still local to this computer, and returns its session. */
function openLocalTask() {
  const { store } = getOpenEpicRegistry().acquireMounted("task", () =>
    openStoreForTest({
      epicId: "task",
      userId: null,
      factories: {
        streamClientFactory: () => ({
          applyUpdate: () => undefined,
          awareness: () => undefined,
          applyArtifactRoomUpdate: () => undefined,
          artifactRoomAwareness: () => undefined,
          retryMigration: () => undefined,
          close: () => undefined,
        }),
        laneSelection: null,
      },
      writeCommand: null,
    }),
  );
  store.setState({ durabilityStatus: "local" });
  return store;
}

/** The tasks of the open tabs, in the strip's order. */
function openTasks(): string[] {
  const { tabsById } = useEpicCanvasStore.getState();
  return useTabsStore
    .getState()
    .stripOrder.map((ref) => tabsById[ref.id]?.epicId ?? ref.kind);
}

function account(labels: LabelDefinition[]): OrganizationAccount {
  return createOrganizationAccount({
    catalog: [DONE, DISMISSED],
    taskLabels: { task: labels.map(applied) },
  });
}

function heldLabels(host: OrganizationAccount): string[] {
  return host.held().taskLabels.task.labels.map((label) => label.labelId);
}

function renderClose(host: OrganizationAccount, title: string) {
  return renderHook(() => useTaskClose("task", title), {
    wrapper: (props: { readonly children: ReactNode }) => (
      <RouterContextProvider router={router}>
        <TabNavigationRouteBridge />
        <host.Provider>{props.children}</host.Provider>
      </RouterContextProvider>
    ),
  });
}

/** Makes the host hold its answer to a command until the returned call. */
function holdAnswer(host: OrganizationAccount): () => Promise<void> {
  const gate = Promise.withResolvers<void>();
  host.state.answer = gate.promise;
  return () =>
    act(async () => {
      gate.resolve();
      await gate.promise;
    });
}

/** Lets everything a call started run to its end. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function untilSent(host: OrganizationAccount): Promise<void> {
  await waitFor(() => {
    expect(host.state.sent).toHaveLength(1);
  });
}

beforeEach(() => {
  __resetTabSyncCoordinatorForTesting();
  __resetTabNavigationControllerForTesting();
  installTabSyncCoordinator({ readyPromise: Promise.resolve() });
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  useLandingDraftStore.setState({ drafts: [], activeDraftId: null });
  useTabsStore.setState({
    version: 2,
    items: [],
    activeItemId: null,
    stripOrder: [],
    systemTabs: { history: null, settings: null },
  });
  useTabRecoveryHistory.setState({ entries: [], ready: true });
  router = newRouter();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  getOpenEpicRegistry().disposeAll();
});

describe("useTaskClose", () => {
  describe("requestClose", () => {
    it.each([
      { intent: "done", label: "l-done" },
      { intent: "dismissed", label: "l-gone" },
    ] as const)(
      "closes the task's tabs once the host accepts it as $intent",
      async ({ intent, label }) => {
        const host = account([]);
        await openTaskTabs();
        const accept = holdAnswer(host);
        const { result } = renderClose(host, "Alpha");

        act(() => {
          result.current.requestClose(intent);
        });
        await untilSent(host);
        await settle();
        expect(openTasks()).toEqual(["other", "task", "task"]);

        await accept();

        await waitFor(() => {
          expect(openTasks()).toEqual(["other"]);
        });
        expect(heldLabels(host)).toEqual([label]);
        act(() => {
          host.frame();
        });
        await waitFor(() => {
          expect(result.current.state).toBe(intent);
        });
      },
    );

    it("leaves the tabs open when the host refuses", async () => {
      const host = account([]);
      await openTaskTabs();
      host.state.refuses = () => true;
      const { result } = renderClose(host, "Alpha");

      act(() => {
        result.current.requestClose("done");
      });
      await untilSent(host);
      await settle();

      expect(openTasks()).toEqual(["other", "task", "task"]);
    });

    it("closes the tabs, moving off them, when its button is gone before the answer", async () => {
      const host = account([]);
      const onScreen = await openTaskTabs();
      await goTo(epicPathname({ epicId: "task", tabId: onScreen }));
      const accept = holdAnswer(host);
      const { result, unmount } = renderClose(host, "Alpha");
      act(() => {
        result.current.requestClose("done");
      });
      await untilSent(host);

      unmount();
      await accept();

      await waitFor(() => {
        expect(openTasks()).toEqual(["other"]);
        expect(router.state.location.pathname).toMatch(/^\/epics\/other\//);
      });
    });
  });

  describe("the tabs it closes", () => {
    it("records a task's only tab as a single close, once, however often it is asked", async () => {
      const host = account([]);
      await openTaskTab();
      const accept = holdAnswer(host);
      const { result } = renderClose(host, "Alpha");
      act(() => {
        result.current.requestClose("done");
      });
      await untilSent(host);
      await waitFor(() => {
        expect(result.current).toMatchObject({
          pending: true,
          canChange: false,
        });
      });

      act(() => {
        result.current.requestClose("dismissed");
      });
      await accept();

      await waitFor(() => {
        expect(openTasks()).toEqual(["other"]);
      });
      await settle();
      expect(host.state.sent).toHaveLength(1);
      expect(heldLabels(host)).toEqual(["l-done"]);
      // A single close comes back in front when the tab is reopened.
      expect(useTabRecoveryHistory.getState().entries).toMatchObject([
        { bulk: false },
      ]);
      expect(result.current.pending).toBe(false);
    });

    it("moves from a task's only tab to its neighbour, and records a single close", async () => {
      const host = account([]);
      const tabId = await openTaskTab();
      await goTo(epicPathname({ epicId: "task", tabId }));
      const { result } = renderClose(host, "Alpha");

      act(() => {
        result.current.requestClose("done");
      });

      await waitFor(() => {
        expect(openTasks()).toEqual(["other"]);
        expect(router.state.location.pathname).toMatch(/^\/epics\/other\//);
      });
      expect(useTabRecoveryHistory.getState().entries).toMatchObject([
        { bulk: false },
      ]);
    });

    it.each([
      { where: "one of them on screen", onScreen: true },
      { where: "neither on screen", onScreen: false },
    ])(
      "closes two tabs as one reopen entry, with $where",
      async ({ onScreen }) => {
        const host = account([]);
        const first = await openTaskTabs();
        if (onScreen)
          await goTo(epicPathname({ epicId: "task", tabId: first }));
        const before = router.state.location.pathname;
        const { result } = renderClose(host, "Alpha");

        act(() => {
          result.current.requestClose("done");
        });

        await waitFor(() => {
          expect(openTasks()).toEqual(["other"]);
        });
        await settle();
        expect(
          useTabRecoveryHistory.getState().entries.map(({ items }) => items),
        ).toEqual([[expect.anything(), expect.anything()]]);
        // Focus moves only off a tab that was on screen.
        const after = router.state.location.pathname;
        if (onScreen) expect(after).toMatch(/^\/epics\/other\//);
        else expect(after).toBe(before);
      },
    );

    it("keeps one with unsynced edits open and says so, and still closes the task", async () => {
      const host = account([]);
      await openTaskTab();
      vi.spyOn(getOpenEpicRegistry(), "hasUnsyncedEdits").mockImplementation(
        (taskId) => taskId === "task",
      );
      const warning = vi.spyOn(toast, "warning");
      const { result } = renderClose(host, "Alpha");

      act(() => {
        result.current.requestClose("done");
      });

      await waitFor(() => {
        expect(warning.mock.calls.map(([text]) => text)).toEqual([
          'Kept "Alpha" open with unsynced edits',
        ]);
      });
      expect(openTasks()).toEqual(["other", "task"]);
      expect(heldLabels(host)).toEqual(["l-done"]);
    });
  });

  describe("reopen", () => {
    // An empty title stays empty on the tab: the strip has its own words for it.
    it.each(["Alpha", ""])(
      "opens the task '%s' in front once the host has removed its labels",
      async (title) => {
        const host = account([DONE, DISMISSED]);
        await openOtherTab();
        const accept = holdAnswer(host);
        const { result } = renderClose(host, title);
        expect(result.current.state).toBe("dismissed");

        act(() => {
          result.current.reopen();
        });
        await untilSent(host);
        await settle();
        expect(openTasks()).toEqual(["other"]);

        await accept();

        await waitFor(() => {
          expect(openTasks()).toEqual(["other", "task"]);
          expect(router.state.location.pathname).toMatch(/^\/epics\/task\//);
        });
        expect(heldLabels(host)).toEqual([]);
        const tabId = useTabsStore.getState().stripOrder[1].id;
        expect(useEpicCanvasStore.getState().tabsById[tabId]?.name).toBe(title);
      },
    );

    it("shows the tab the task already has, and opens no other", async () => {
      const host = account([DONE]);
      await openTaskTabs();
      const { result } = renderClose(host, "Alpha");

      act(() => {
        result.current.reopen();
      });

      await waitFor(() => {
        expect(router.state.location.pathname).toMatch(/^\/epics\/task\//);
      });
      expect(openTasks()).toEqual(["other", "task", "task"]);
    });

    it("opens nothing when the host refuses", async () => {
      const host = account([DONE]);
      await openOtherTab();
      host.state.refuses = () => true;
      const { result } = renderClose(host, "Alpha");

      act(() => {
        result.current.reopen();
      });
      await untilSent(host);
      await settle();

      expect(openTasks()).toEqual(["other"]);
    });

    it("opens the task when its button is gone before the answer", async () => {
      const host = account([DONE]);
      await openOtherTab();
      const accept = holdAnswer(host);
      const { result, unmount } = renderClose(host, "Alpha");
      act(() => {
        result.current.reopen();
      });
      await untilSent(host);

      unmount();
      await accept();

      await waitFor(() => {
        expect(openTasks()).toEqual(["other", "task"]);
      });
    });

    it("takes the place of the empty draft the person is on by then", async () => {
      const host = account([DONE]);
      await openOtherTab();
      const accept = holdAnswer(host);
      const { result } = renderClose(host, "Alpha");
      act(() => {
        result.current.reopen();
      });
      await untilSent(host);

      const draftId = useLandingDraftStore.getState().createDraft(null);
      await goTo(`/draft/${draftId}`);
      expect(openTasks()).toEqual(["other", "draft"]);
      await accept();

      await waitFor(() => {
        expect(openTasks()).toEqual(["other", "task"]);
      });
    });

    it("doesn't open a task that is being deleted by then", async () => {
      const host = account([DONE]);
      await openOtherTab();
      const { result } = renderHook(
        () => ({
          task: useTaskClose("task", "Alpha"),
          deletion: useMutation<void, Error, BatchDeleteEpicVariables>({
            mutationKey: epicMutationKeys.batchDelete(),
            mutationFn: () => new Promise<void>(() => undefined),
          }),
        }),
        {
          wrapper: (props: { readonly children: ReactNode }) => (
            <RouterContextProvider router={router}>
              <host.Provider>{props.children}</host.Provider>
            </RouterContextProvider>
          ),
        },
      );
      const accept = holdAnswer(host);
      act(() => {
        result.current.task.reopen();
      });
      await untilSent(host);
      act(() => {
        result.current.deletion.mutate({
          ids: ["task"],
          isLocalHomedNow: () => false,
          boundUserId: ACCOUNT_ID,
          worktreeCleanup: null,
        });
      });

      await accept();
      await settle();

      expect(heldLabels(host)).toEqual([]);
      expect(openTasks()).toEqual(["other"]);
    });
  });

  it("does nothing for a task still local to this computer", async () => {
    openLocalTask();
    const host = account([DONE]);
    await openOtherTab();
    const { result } = renderClose(host, "Alpha");
    expect(result.current.canChange).toBe(false);

    act(() => {
      result.current.requestClose("dismissed");
      result.current.reopen();
    });
    await settle();

    expect(host.state.sent).toEqual([]);
    expect(openTasks()).toEqual(["other"]);
  });

  it("closes a task once it is no longer local to this computer", async () => {
    const session = openLocalTask();
    const host = account([]);
    const { result } = renderClose(host, "Alpha");
    expect(result.current.markable).toBe(false);

    act(() => {
      session.setState({ durabilityStatus: null });
    });
    await waitFor(() => {
      expect(result.current).toMatchObject({ markable: true, canChange: true });
    });
    act(() => {
      result.current.requestClose("done");
    });

    await waitFor(() => {
      expect(heldLabels(host)).toEqual(["l-done"]);
    });
  });
});
