import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
} from "@/hooks/organization/__tests__/organization-account-fixture";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: "/" } } }),
}));

const DONE = customLabel("done-label", "Done", ACCOUNT_ID);

function openContextMenu(
  labels: (typeof DONE)[],
  onReopen: (sent: number) => void,
): void {
  const host = createOrganizationAccount({
    catalog: [DONE],
    taskLabels: { task: labels.map(applied) },
  });
  render(
    <host.Provider>
      <ContextMenu>
        <ContextMenuTrigger>Row</ContextMenuTrigger>
        <ContextMenuContent>
          <TaskLifecycleMenuItems
            taskId="task"
            title="Alpha"
            canEdit
            roleKnown
            localHomed={false}
            dropdown={false}
            onReopen={() => onReopen(host.state.sent.length)}
          />
        </ContextMenuContent>
      </ContextMenu>
    </host.Provider>,
  );
  fireEvent.contextMenu(screen.getByText("Row"));
}

afterEach(cleanup);

describe("TaskLifecycleMenuItems in a context menu", () => {
  it("tells its host before it reopens the task", async () => {
    const onReopen = vi.fn<(sent: number) => void>();
    openContextMenu([DONE], onReopen);

    await userEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));

    // Nothing had gone to the host by then.
    expect(onReopen.mock.calls).toEqual([[0]]);
  });

  it("tells its host nothing when it closes the task", async () => {
    const onReopen = vi.fn<(sent: number) => void>();
    openContextMenu([], onReopen);

    await userEvent.click(screen.getByRole("menuitem", { name: "Mark done" }));

    expect(onReopen).not.toHaveBeenCalled();
  });
});
