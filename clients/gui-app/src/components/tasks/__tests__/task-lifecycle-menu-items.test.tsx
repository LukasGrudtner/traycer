import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskLifecycleMenuItems } from "@/components/tasks/task-lifecycle-menu-items";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  ACCOUNT_ID,
  applied,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";
import { TaskReopenWindowContext } from "@/hooks/tasks/task-reopen-window-context";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: "/" } } }),
}));

const DONE = customLabel("done-label", "Done", ACCOUNT_ID);

/** The entries in a row's context menu, in a list shown in a window. */
function openContextMenu(
  labels: (typeof DONE)[],
  closeWindow: () => void,
): OrganizationAccount {
  const host = createOrganizationAccount({
    catalog: [DONE],
    taskLabels: { task: labels.map(applied) },
  });
  render(
    <host.Provider>
      <TaskReopenWindowContext value={closeWindow}>
        <ContextMenu>
          <ContextMenuTrigger>Row</ContextMenuTrigger>
          <ContextMenuContent>
            <TaskLifecycleMenuItems
              taskId="task"
              title="Alpha"
              canEdit
              dropdown={false}
            />
          </ContextMenuContent>
        </ContextMenu>
      </TaskReopenWindowContext>
    </host.Provider>,
  );
  fireEvent.contextMenu(screen.getByText("Row"));
  return host;
}

afterEach(cleanup);

describe("TaskLifecycleMenuItems in a context menu", () => {
  it("closes the list's window once the host reopened the task", async () => {
    const closeWindow = vi.fn();
    openContextMenu([DONE], closeWindow);

    await userEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));

    await waitFor(() => {
      expect(closeWindow).toHaveBeenCalledTimes(1);
    });
  });

  it("leaves the window open when it closes a task", async () => {
    const closeWindow = vi.fn();
    const host = openContextMenu([], closeWindow);

    await userEvent.click(screen.getByRole("menuitem", { name: "Mark done" }));

    await waitFor(() => {
      expect(host.held().taskLabels.task.labels).toHaveLength(1);
    });
    expect(closeWindow).not.toHaveBeenCalled();
  });
});
