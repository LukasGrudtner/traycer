/**
 * Closing and reopening from a task's menu, through the real menu and hook,
 * over the organization account fixture.
 */
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import { TaskOrganizationMenu } from "@/components/organization/task-organization-menu";
import { taskLifecycleOf } from "@/hooks/organization/use-task-lifecycle";
import {
  DropdownMenu,
  DropdownMenuContent,
} from "@/components/ui/dropdown-menu";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: "/" } } }),
  useRouterState: () => "/",
}));
vi.mock("@/providers/windows-bridge-context", () => ({
  useWindowsBridge: () => null,
}));

const sessions = vi.hoisted(() => ({ handles: new Map<string, object>() }));
vi.mock("@/lib/registries/epic-session-registry", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/registries/epic-session-registry")
  >()),
  epicHasUnsyncedEdits: () => false,
  releaseOpenEpicSessionIfUnused: () => undefined,
  getOpenEpicRegistry: () => ({
    subscribe: () => () => undefined,
    peek: (epicId: string) => sessions.handles.get(epicId) ?? null,
  }),
}));

const DONE = customLabel("done-label", "Done", ACCOUNT_ID);
const DISMISSED = customLabel("dismissed-label", "Dismissed", ACCOUNT_ID);
const NO_ACCESS = "You need edit access to change this task.";
const ENTRY = /^(Mark done|Dismiss task|Reopen)$/;

function openMenu(
  host: OrganizationAccount,
  props: {
    readonly canEdit: boolean;
    readonly roleKnown: boolean;
    readonly localHomed: boolean;
  },
): void {
  render(
    <host.Provider>
      <DropdownMenu open>
        <DropdownMenuContent>
          <TaskOrganizationMenu
            taskId="epic-a"
            title="Alpha"
            canEdit={props.canEdit}
            roleKnown={props.roleKnown}
            localHomed={props.localHomed}
            dropdown
            onEditGroup={null}
            onReopen={null}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </host.Provider>,
  );
}

function entries(): HTMLElement[] {
  return screen.queryAllByRole("menuitem", { name: ENTRY });
}

function names(items: readonly HTMLElement[]): (string | null)[] {
  return items.map((item) => item.textContent);
}

function disabled(items: readonly HTMLElement[]): boolean[] {
  return items.map((item) => item.getAttribute("aria-disabled") === "true");
}

function account(labels: LabelDefinition[]): OrganizationAccount {
  return createOrganizationAccount({
    catalog: [DONE, DISMISSED],
    taskLabels: { "epic-a": labels.map(applied) },
  });
}

beforeEach(() => {
  sessions.handles.clear();
});
afterEach(cleanup);

describe("a task menu's closing entries", () => {
  it.each([
    { state: "done", labels: [DONE] },
    { state: "dismissed", labels: [DISMISSED] },
  ])("lead the menu as Reopen alone for a $state task", ({ labels }) => {
    openMenu(account(labels), {
      canEdit: true,
      roleKnown: true,
      localHomed: false,
    });

    expect(names(entries())).toEqual(["Reopen"]);
    expect(screen.getAllByRole("menuitem")[0]).toBe(entries()[0]);
  });

  it.each([
    { pick: "Mark done", labels: [], becomes: "done" },
    { pick: "Dismiss task", labels: [], becomes: "dismissed" },
    { pick: "Reopen", labels: [DISMISSED], becomes: "open" },
  ])("$pick makes the task $becomes", async ({ pick, labels, becomes }) => {
    const host = account(labels);
    openMenu(host, { canEdit: true, roleKnown: true, localHomed: false });

    await userEvent.click(screen.getByRole("menuitem", { name: pick }));

    await waitFor(() => {
      expect(taskLifecycleOf(host.held(), ACCOUNT_ID, "epic-a")).toBe(becomes);
    });
  });

  it("lead the menu as Mark done and Dismiss task for an open task", () => {
    openMenu(account([]), {
      canEdit: true,
      roleKnown: true,
      localHomed: false,
    });

    expect(names(screen.getAllByRole("menuitem").slice(0, 3))).toEqual([
      "Mark done",
      "Dismiss task",
      "Labels",
    ]);
    expect(disabled(entries())).toEqual([false, false]);
    expect(screen.queryByText(NO_ACCESS)).toBeNull();
  });

  it("are disabled without edit access, and say so", () => {
    openMenu(account([]), {
      canEdit: false,
      roleKnown: true,
      localHomed: false,
    });

    expect(names(entries())).toEqual(["Mark done", "Dismiss task"]);
    expect(disabled(entries())).toEqual([true, true]);
    const reason = screen.getByText(NO_ACCESS);
    for (const entry of entries())
      expect(entry.getAttribute("aria-describedby")).toBe(reason.id);
  });

  // Whether the person may edit isn't known either while the account can't be
  // reached, so nothing is said about it.
  it.each([
    { why: "no edit can be sent", canEdit: true, supported: false },
    { why: "neither is known", canEdit: false, supported: false },
  ])("are disabled without a word where $why", ({ canEdit, supported }) => {
    const host = account([]);
    host.state.supported = supported;

    openMenu(host, { canEdit, roleKnown: true, localHomed: false });

    expect(disabled(entries())).toEqual([true, true]);
    expect(screen.queryByText(NO_ACCESS)).toBeNull();
  });

  it("are disabled without a word while the person's role is not known", () => {
    openMenu(account([]), {
      canEdit: false,
      roleKnown: false,
      localHomed: false,
    });

    expect(disabled(entries())).toEqual([true, true]);
    expect(screen.queryByText(NO_ACCESS)).toBeNull();
  });

  // A viewer, so that a missing right isn't blamed for the wait.
  it.each([true, false])(
    "are disabled without a word before the task's own labels arrive, with edit access %s",
    (canEdit) => {
      const host = createOrganizationAccount({
        catalog: [DONE],
        taskLabels: {},
      });

      openMenu(host, { canEdit, roleKnown: true, localHomed: false });

      expect(disabled(entries())).toEqual([true, true]);
      expect(screen.queryByText(NO_ACCESS)).toBeNull();
    },
  );

  it("are disabled while the account's view is loading", () => {
    const host = account([]);
    host.state.loaded = false;

    openMenu(host, { canEdit: true, roleKnown: true, localHomed: false });

    expect(disabled(entries())).toEqual([true, true]);
    expect(screen.queryByText(NO_ACCESS)).toBeNull();
  });

  it("are disabled and show progress while a change to the task is out", async () => {
    const host = account([DONE]);
    const answer = Promise.withResolvers<void>();
    host.state.answer = answer.promise;
    openMenu(host, { canEdit: true, roleKnown: true, localHomed: false });
    expect(entries()[0].querySelector("svg")).not.toBeNull();

    await userEvent.click(entries()[0]);

    await waitFor(() => {
      expect(disabled(entries())).toEqual([true]);
    });
    expect(
      within(entries()[0]).getByTestId("task-lifecycle-pending"),
    ).toBeTruthy();
    expect(entries()[0].querySelector("svg")).toBeNull();
    expect(entries()[0].textContent).toContain("Reopen");
    await act(async () => {
      answer.resolve();
      await answer.promise;
    });
  });

  it("are not drawn where the host cannot organize tasks", () => {
    const host = account([]);
    host.state.supported = false;
    host.state.hostSupport = false;
    host.state.loaded = false;

    openMenu(host, { canEdit: true, roleKnown: true, localHomed: false });

    expect(entries()).toEqual([]);
    expect(
      screen.getByRole("menuitem", {
        name: "Update this device to organize tasks",
      }),
    ).toBeTruthy();
  });

  it("are not drawn for a task its host knows to be local, with no open session", () => {
    openMenu(account([]), { canEdit: true, roleKnown: true, localHomed: true });

    expect(entries()).toEqual([]);
  });

  it("appear once an open local task is promoted", () => {
    const session = createStore(() => ({
      durabilityStatus: "local" as "local" | null,
    }));
    sessions.handles.set("epic-a", { store: session });
    openMenu(account([]), { canEdit: true, roleKnown: true, localHomed: true });
    expect(entries()).toEqual([]);

    act(() => {
      session.setState({ durabilityStatus: null });
    });

    expect(names(entries())).toEqual(["Mark done", "Dismiss task"]);
  });
});
