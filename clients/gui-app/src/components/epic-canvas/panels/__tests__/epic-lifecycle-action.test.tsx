import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionRole } from "@traycer/protocol/host/epic/unary-schemas";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import { EpicLifecycleAction } from "@/components/epic-canvas/panels/epic-lifecycle-action";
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

/** The status row's control over an open session of "task". */
function renderAction(
  host: OrganizationAccount,
  session: { readonly role: PermissionRole | null; readonly local: boolean },
): void {
  const handle = __getOpenEpicRegistryForTests().acquireMounted("task", () =>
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
  handle.store.setState({
    permissionRole: session.role,
    durabilityStatus: session.local ? "local" : null,
  });
  const tabId = useEpicCanvasStore.getState().openEpicTab("task", "Alpha");
  render(
    <host.Provider>
      <EpicSessionContext.Provider value={handle}>
        <EpicLifecycleAction epicId="task" tabId={tabId} />
      </EpicSessionContext.Provider>
    </host.Provider>,
  );
}

function trigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Task state: / });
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

describe("EpicLifecycleAction", () => {
  it.each([
    { state: "Open", labels: [] },
    { state: "Done", labels: [DONE] },
    { state: "Dismissed", labels: [DISMISSED] },
  ])("shows that a task is $state", ({ state, labels }) => {
    renderAction(account(labels), EDITOR);

    expect(trigger().textContent).toBe(state);
  });

  it("says what each way of closing an open task means", async () => {
    renderAction(account([]), EDITOR);

    await userEvent.click(trigger());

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

  it("closes the task as chosen, disabled and spinning until the host answers", async () => {
    const host = account([]);
    const answer = Promise.withResolvers<void>();
    host.state.answer = answer.promise;
    renderAction(host, EDITOR);

    await userEvent.click(trigger());
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Dismiss task" }),
    );

    await waitFor(() => {
      expect(trigger()).toHaveProperty("disabled", true);
    });
    expect(screen.getByTestId("epic-lifecycle-pending")).toBeTruthy();
    expect(trigger().textContent).toContain("Open");

    await act(async () => {
      answer.resolve();
      await answer.promise;
    });

    await waitFor(() => {
      expect(trigger()).toHaveProperty("disabled", false);
    });
    expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "task")).toBe("dismissed");
  });

  it("reopens a closed task", async () => {
    const host = account([DONE]);
    renderAction(host, EDITOR);

    await userEvent.click(trigger());
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Reopen"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));

    await waitFor(() => {
      expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "task")).toBe("open");
    });
  });

  it("explains a viewer's disabled entries", async () => {
    renderAction(account([]), { role: "viewer", local: false });

    await userEvent.click(trigger());

    for (const item of screen.getAllByRole("menuitem"))
      expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByText("You need edit access to change this task."),
    ).toBeTruthy();
  });

  it("doesn't blame a missing right before the role is known", async () => {
    renderAction(account([]), { role: null, local: false });

    await userEvent.click(trigger());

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
    expect(screen.queryByRole("button")).toBeNull();

    act(() => {
      host.frame();
    });

    await waitFor(() => {
      expect(trigger().textContent).toBe("Done");
    });
  });

  it.each([
    { why: "for a task still local", local: true, loaded: true },
    { why: "before the labels are known", local: false, loaded: false },
  ])("is not drawn $why", ({ local, loaded }) => {
    const host = account([DONE]);
    host.state.loaded = loaded;

    renderAction(host, { role: "owner", local });

    expect(screen.queryByRole("button")).toBeNull();
  });
});
