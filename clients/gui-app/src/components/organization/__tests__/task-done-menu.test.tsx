/**
 * "Mark as done" in a task's menu, through the real menu and hook, over the
 * organization account fixture.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import { TaskOrganizationMenu } from "@/components/organization/task-organization-menu";
import { isTaskDone } from "@/hooks/organization/use-task-done";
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
vi.mock("@/lib/registries/epic-session-registry", () => ({
  epicHasUnsyncedEdits: () => false,
  releaseOpenEpicSessionIfUnused: () => undefined,
  getOpenEpicRegistry: () => ({
    subscribe: () => () => undefined,
    peek: (epicId: string) => sessions.handles.get(epicId) ?? null,
  }),
  getEpicSessionHandleHostId: () => null,
  getEpicSessionHostId: () => null,
}));

const DONE = customLabel("done-label", "Done", ACCOUNT_ID);
const ENTRY = /^Mark as (not )?done$/;

function openMenu(
  host: OrganizationAccount,
  props: { readonly canEdit: boolean; readonly localHomed: boolean },
): void {
  render(
    <host.Provider>
      <DropdownMenu open>
        <DropdownMenuContent>
          <TaskOrganizationMenu
            taskId="epic-a"
            title="Alpha"
            canEdit={props.canEdit}
            localHomed={props.localHomed}
            dropdown
            onEditGroup={null}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </host.Provider>,
  );
}

function entry(): HTMLElement | null {
  return screen.queryByRole("menuitem", { name: ENTRY });
}

function account(done: boolean): OrganizationAccount {
  return createOrganizationAccount({
    catalog: [DONE],
    taskLabels: done ? { "epic-a": [applied(DONE)] } : {},
  });
}

beforeEach(() => {
  sessions.handles.clear();
});
afterEach(cleanup);

describe("a task menu's done entry", () => {
  it.each([
    { done: false, name: "Mark as done", becomes: "Mark as not done" },
    { done: true, name: "Mark as not done", becomes: "Mark as done" },
  ])("leads the menu as '$name', and changes it", async (row) => {
    const host = account(row.done);
    openMenu(host, { canEdit: true, localHomed: false });
    const first = screen.getAllByRole("menuitem")[0];
    expect(first.textContent).toBe(row.name);

    await userEvent.click(first);
    await waitFor(() => {
      expect(isTaskDone(host.held(), ACCOUNT_ID, "epic-a")).toBe(!row.done);
    });
    act(() => {
      host.frame();
    });

    await waitFor(() => {
      expect(entry()?.textContent).toBe(row.becomes);
    });
  });

  it.each([
    { why: "the person cannot edit the task", canEdit: false, supported: true },
    { why: "no edit can be sent", canEdit: true, supported: false },
  ])("is disabled where $why", ({ canEdit, supported }) => {
    const host = account(false);
    host.state.supported = supported;

    openMenu(host, { canEdit, localHomed: false });

    expect(entry()?.getAttribute("aria-disabled")).toBe("true");
  });

  it("is not drawn while the task's labels are not loaded", () => {
    const host = account(true);
    host.state.loaded = false;

    openMenu(host, { canEdit: true, localHomed: false });

    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(0);
    expect(entry()).toBeNull();
  });

  it("is not drawn for a task its host knows to be local, with no open session", () => {
    openMenu(account(false), { canEdit: true, localHomed: true });

    expect(entry()).toBeNull();
  });

  it("appears once an open local task is promoted", () => {
    const session = createStore(() => ({
      durabilityStatus: "local" as "local" | null,
    }));
    sessions.handles.set("epic-a", { store: session });
    openMenu(account(false), { canEdit: true, localHomed: true });
    expect(entry()).toBeNull();

    act(() => {
      session.setState({ durabilityStatus: null });
    });

    expect(entry()?.textContent).toBe("Mark as done");
  });
});
