/**
 * The palette's closing commands, through the real palette and its real source.
 * As in the app, the palette is outside the organization's provider and the
 * router, and only the host component that serves it is inside.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionRole } from "@traycer/protocol/host/epic/unary-schemas";
import { CommandPalette } from "@/components/command-palette/command-palette";
import { CommandPaletteRouterContext } from "@/components/command-palette/command-palette-context";
import { TaskLifecycleCommandHost } from "@/components/command-palette/task-lifecycle-command-host";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";
import { taskLifecycleOf } from "@/hooks/organization/use-task-lifecycle";
import type { KeybindingRouter } from "@/lib/keybindings/dispatch";
import { __getOpenEpicRegistryForTests } from "@/lib/registries/epic-session-registry";
import { epicPathname } from "@/lib/routes";
import { useCommandPaletteStore } from "@/stores/command-palette/command-palette-store";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { openStoreForTest } from "@/stores/epics/open-epic/test-support/open-store-for-test";

// Both ask a host for their rows, which this suite has none of.
vi.mock("@/lib/commands/sources/epics.source", () => ({
  epicsSource: { id: "epics", useItems: () => [] },
}));
vi.mock("@/lib/commands/sources/composer.source", () => ({
  composerSource: { id: "composer", useItems: () => [] },
}));

const NO_ACCESS = "You need edit access to change this task.";
const DONE = customLabel("l-done", "Done", ACCOUNT_ID);
const DISMISSED = customLabel("l-gone", "Dismissed", ACCOUNT_ID);

let pathname = "/";
const ROUTER: KeybindingRouter = {
  getPathname: () => pathname,
  navigateHome: () => undefined,
  navigateSettings: () => undefined,
  navigateToEpic: () => undefined,
  navigateToEpicTab: () => undefined,
  navigateToEpicList: () => undefined,
  navigateSettingsSection: () => undefined,
  navigateToTabIntent: () => undefined,
  goBack: () => undefined,
  goForward: () => undefined,
  isHistoryNavAvailable: () => false,
  canGoBack: () => false,
  canGoForward: () => false,
};

/** "open-task" has no label, "done-task" is done. */
function account(): OrganizationAccount {
  return createOrganizationAccount({
    catalog: [DONE, DISMISSED],
    taskLabels: { "open-task": [], "done-task": [applied(DONE)] },
  });
}

function renderApp(host: OrganizationAccount): void {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <CommandPaletteRouterContext.Provider value={ROUTER}>
      <RouterContextProvider router={router}>
        <host.Provider>
          <TaskLifecycleCommandHost />
        </host.Provider>
      </RouterContextProvider>
      <CommandPalette />
    </CommandPaletteRouterContext.Provider>,
  );
}

/** Brings a task's tab to the front, with its session open. */
function showTask(taskId: string, role: PermissionRole): void {
  const { store } = __getOpenEpicRegistryForTests().acquireMounted(taskId, () =>
    openStoreForTest({
      epicId: taskId,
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
  act(() => {
    store.setState({ permissionRole: role });
    const tabId = useEpicCanvasStore.getState().openEpicTab(taskId, taskId);
    useEpicCanvasStore.setState({ activeTabId: tabId });
    pathname = epicPathname({ epicId: taskId, tabId });
  });
}

function openPalette(): void {
  act(() => {
    useCommandPaletteStore.getState().setOpen(true);
  });
}

/** Which of the closing commands the open palette lists. */
function commands(): string[] {
  return ["Mark done", "Dismiss task", "Reopen"].filter(
    (label) => screen.queryByText(label) !== null,
  );
}

function row(label: string): HTMLElement {
  const option = screen.getByText(label).closest<HTMLElement>("[cmdk-item]");
  if (option === null) throw new Error(`no row for ${label}`);
  return option;
}

beforeEach(() => {
  __getOpenEpicRegistryForTests().disposeAll();
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  useCommandPaletteStore.setState({
    open: false,
    query: "",
    recentIds: [],
    pinnedIds: [],
  });
  pathname = "/";
});
afterEach(() => {
  cleanup();
  __getOpenEpicRegistryForTests().disposeAll();
});

describe("the palette's closing commands", () => {
  it("close the open task in front", async () => {
    const host = account();
    renderApp(host);
    showTask("open-task", "editor");
    openPalette();
    expect(commands()).toEqual(["Mark done", "Dismiss task"]);

    fireEvent.click(screen.getByText("Dismiss task"));

    await waitFor(() => {
      expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "open-task")).toBe(
        "dismissed",
      );
    });
  });

  it("follow the task in front from one opening to the next", async () => {
    const host = account();
    renderApp(host);
    showTask("open-task", "editor");
    openPalette();
    act(() => {
      useCommandPaletteStore.getState().setOpen(false);
    });

    showTask("done-task", "editor");
    openPalette();
    expect(commands()).toEqual(["Reopen"]);
    fireEvent.click(screen.getByText("Reopen"));

    await waitFor(() => {
      expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "done-task")).toBe(
        "open",
      );
    });
    expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "open-task")).toBe("open");
  });

  it.each(["close", "finish", "archive"])("are found by %s", (query) => {
    renderApp(account());
    showTask("open-task", "editor");
    openPalette();

    act(() => {
      useCommandPaletteStore.getState().setQuery(query);
    });

    expect(commands()).toEqual(["Mark done", "Dismiss task"]);
  });

  it("are off without edit access, and say why", () => {
    renderApp(account());
    showTask("open-task", "viewer");
    openPalette();

    for (const label of ["Mark done", "Dismiss task"]) {
      expect(row(label).getAttribute("aria-disabled")).toBe("true");
      expect(row(label).textContent).toContain(NO_ACCESS);
    }
  });

  it("are off without a word while the account can't be changed", () => {
    const host = account();
    host.state.supported = false;
    renderApp(host);
    showTask("open-task", "viewer");
    openPalette();

    expect(row("Mark done").getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText(NO_ACCESS)).toBeNull();
  });

  it("still pin while off, and do nothing when chosen", async () => {
    // Tailwind's rule for the class: this suite loads no stylesheet.
    const style = document.createElement("style");
    style.textContent = `[class~="data-[disabled=true]:pointer-events-none"][data-disabled="true"] { pointer-events: none }`;
    document.head.append(style);
    const host = account();
    renderApp(host);
    showTask("open-task", "viewer");
    openPalette();
    const pin = () =>
      within(row("Mark done")).getByRole("button", { name: /command$/ });

    await userEvent.click(pin());
    expect(useCommandPaletteStore.getState().pinnedIds).toEqual([
      "task-lifecycle:done",
    ]);
    await userEvent.click(pin());
    expect(useCommandPaletteStore.getState().pinnedIds).toEqual([]);

    await userEvent.click(screen.getByText("Mark done"));
    expect(useCommandPaletteStore.getState().open).toBe(true);
    expect(host.state.sent).toEqual([]);
    style.remove();
  });

  it("are listed once the task's own labels arrive", async () => {
    const host = createOrganizationAccount({ catalog: [DONE], taskLabels: {} });
    host.holdUnseen("done-task", [applied(DONE)]);
    renderApp(host);
    showTask("done-task", "editor");
    openPalette();
    expect(commands()).toEqual([]);

    act(() => {
      host.frame();
    });

    await waitFor(() => {
      expect(commands()).toEqual(["Reopen"]);
    });
  });

  it("are not listed with no task open", () => {
    renderApp(account());
    openPalette();

    expect(screen.getByText("New project")).toBeTruthy();
    expect(commands()).toEqual([]);
  });

  it("are not listed for a task whose tab is behind another page", () => {
    renderApp(account());
    showTask("open-task", "editor");
    pathname = "/";
    openPalette();

    expect(commands()).toEqual([]);
  });

  it("are not listed for a task still local to this computer", () => {
    renderApp(account());
    showTask("open-task", "owner");
    __getOpenEpicRegistryForTests()
      .peek("open-task")
      ?.store.setState({ durabilityStatus: "local" });
    openPalette();

    expect(commands()).toEqual([]);
  });
});
