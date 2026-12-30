import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionRole } from "@traycer/protocol/host/epic/unary-schemas";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import {
  EpicLifecycleAction,
  EpicLifecycleMenuItems,
} from "@/components/epic-canvas/panels/epic-lifecycle-action";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";
import { taskLifecycleOf } from "@/hooks/organization/use-task-lifecycle";
import {
  __getOpenEpicRegistryForTests,
  EpicSessionContext,
} from "@/lib/registries/epic-session-registry";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { silentLaneFactories } from "@/stores/epics/open-epic/test-support/lane-session-fixture";
import { openStoreForTest } from "@/stores/epics/open-epic/test-support/open-store-for-test";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: "/" } } }),
  useRouterState: () => "/",
}));

const DONE = customLabel("l-done", "Done", ACCOUNT_ID);
const DISMISSED = customLabel("l-gone", "Dismissed", ACCOUNT_ID);

function account(labels: LabelDefinition[]): OrganizationAccount {
  return createOrganizationAccount({
    catalog: [DONE, DISMISSED],
    taskLabels: { task: labels.map(applied) },
  });
}

/** The state button and the panel's "…" over an open session of "task". */
function renderAction(
  host: OrganizationAccount,
  session: { readonly role: PermissionRole | null; readonly local: boolean },
): void {
  const handle = __getOpenEpicRegistryForTests().acquireMounted("task", () =>
    openStoreForTest({
      epicId: "task",
      userId: null,
      factories: silentLaneFactories(),
      writeCommand: null,
    }),
  );
  handle.store.setState({
    permissionRole: session.role,
    durabilityStatus: session.local ? "local" : null,
  });
  const tabId = useEpicCanvasStore.getState().openEpicTab("task", "Alpha");
  render(
    <host.Provider>
      <EpicSessionContext.Provider value={handle}>
        <EpicLifecycleAction epicId="task" tabId={tabId} />
        <DropdownMenu>
          <DropdownMenuTrigger>More</DropdownMenuTrigger>
          <DropdownMenuContent>
            <EpicLifecycleMenuItems epicId="task" tabId={tabId} />
          </DropdownMenuContent>
        </DropdownMenu>
      </EpicSessionContext.Provider>
    </host.Provider>,
  );
}

function openMore(): Promise<void> {
  return userEvent.click(screen.getByRole("button", { name: "More" }));
}

function stateButton(): HTMLElement | null {
  return screen.queryByRole("button", { name: /^Task state: / });
}

const EDITOR = { role: "editor", local: false } as const;

beforeEach(() => {
  __getOpenEpicRegistryForTests().disposeAll();
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
});
afterEach(() => {
  cleanup();
  __getOpenEpicRegistryForTests().disposeAll();
});

describe("the task panel's state button and menu entries", () => {
  it.each([
    { state: "Done", labels: [DONE] },
    { state: "Dismissed", labels: [DISMISSED] },
  ])("draws a button for a task that is $state", ({ state, labels }) => {
    renderAction(account(labels), EDITOR);

    expect(stateButton()?.getAttribute("aria-label")).toBe(
      `Task state: ${state}`,
    );
  });

  it("draws no button for an open task, and says in the menu what closing means", async () => {
    renderAction(account([]), EDITOR);
    expect(stateButton()).toBeNull();

    await openMore();

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual([
      "Mark doneThe work is finished. Its tabs close.",
      "Dismiss taskYou won't use it. Its tabs close.",
    ]);
    expect(
      screen.getByRole("menuitem", {
        name: "Dismiss task",
        description: "You won't use it. Its tabs close.",
      }),
    ).toBeTruthy();
  });

  it("closes the task as chosen, and the button then shows it", async () => {
    const host = account([]);
    renderAction(host, EDITOR);

    await openMore();
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Dismiss task" }),
    );
    await waitFor(() => {
      expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "task")).toBe(
        "dismissed",
      );
    });
    act(() => {
      host.frame();
    });

    await waitFor(() => {
      expect(stateButton()?.getAttribute("aria-label")).toBe(
        "Task state: Dismissed",
      );
    });
  });

  it("is disabled and spinning while a reopen is out", async () => {
    const host = account([DONE]);
    const answer = Promise.withResolvers<void>();
    host.state.answer = answer.promise;
    renderAction(host, EDITOR);

    await userEvent.click(screen.getByRole("button", { name: /^Task state/ }));
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Reopen"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));

    await waitFor(() => {
      expect(stateButton()).toHaveProperty("disabled", true);
    });
    expect(screen.getByTestId("epic-lifecycle-pending")).toBeTruthy();

    await act(async () => {
      answer.resolve();
      await answer.promise;
    });
    await waitFor(() => {
      expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "task")).toBe("open");
    });
  });

  it("leaves the entries off before the role is known", async () => {
    renderAction(account([]), { role: null, local: false });

    await openMore();

    expect(
      screen
        .getByRole("menuitem", { name: "Mark done" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(screen.queryByText(/edit access/)).toBeNull();
  });

  it("appears with the task's own labels, which follow the account's", async () => {
    const host = createOrganizationAccount({ catalog: [DONE], taskLabels: {} });
    host.holdUnseen("task", [applied(DONE)]);
    renderAction(host, EDITOR);
    expect(stateButton()).toBeNull();

    act(() => {
      host.frame();
    });

    await waitFor(() => {
      expect(stateButton()).not.toBeNull();
    });
  });

  it.each([
    { why: "for a task still local", local: true, loaded: true },
    { why: "before the labels are known", local: false, loaded: false },
  ])("is not drawn $why", ({ local, loaded }) => {
    const host = account([DONE]);
    host.state.loaded = loaded;

    renderAction(host, { role: "owner", local });

    expect(stateButton()).toBeNull();
  });
});
