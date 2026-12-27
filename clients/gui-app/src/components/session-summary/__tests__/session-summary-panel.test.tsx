import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { TestRouterProvider } from "@/__tests__/with-test-router";
import { useLastRequestStore } from "@/stores/session-summary/last-request-store";
import type { AgentActivityCoverage } from "@/lib/agent-activity";
import { EMPTY_NOTIFICATION_INDICATOR_STATE } from "@/stores/notifications/notification-indicator-state";
import { sessionStateOf, type AgentSignals } from "../session-state";
import { SessionSummaryPanel } from "../session-summary-panel";

vi.mock("@/components/epic-canvas/hooks/use-canvas-host-id", () => ({
  useCanvasHostId: () => "host-1",
}));

// What the panel says of where the task works has its own suite.
vi.mock("../task-workspace-summary", () => ({
  TaskWorkspaceSummary: (props: {
    readonly epicId: string;
    readonly hostId: string | null;
  }) => (
    <div data-testid="task-workspace-summary">
      {props.epicId} on {props.hostId ?? "the selected computer"}
    </div>
  ),
}));

const IDLE: AgentSignals = {
  indicator: EMPTY_NOTIFICATION_INDICATOR_STATE,
  tier: undefined,
};
const WAITING: AgentSignals = { ...IDLE, tier: "background" };
const WORKING: AgentSignals = { ...IDLE, tier: "turn" };
const FAILED: AgentSignals = {
  ...IDLE,
  indicator: {
    ...EMPTY_NOTIFICATION_INDICATOR_STATE,
    unreadFailure: true,
    unreadTerminalFailure: true,
  },
};
const ASKING: AgentSignals = {
  ...IDLE,
  indicator: { ...EMPTY_NOTIFICATION_INDICATOR_STATE, pendingInterview: true },
};
const NEEDS_APPROVAL: AgentSignals = {
  ...IDLE,
  indicator: { ...EMPTY_NOTIFICATION_INDICATOR_STATE, pendingApproval: true },
};

async function renderPanel(
  agents: ReadonlyArray<AgentSignals>,
  coverage: AgentActivityCoverage,
): Promise<void> {
  render(
    <TestRouterProvider>
      <SessionSummaryPanel
        epicId="task-1"
        state={sessionStateOf(agents, coverage)}
        beforeOpen={null}
      />
    </TestRouterProvider>,
  );
  await screen.findByText("Your requests will show here.");
}

beforeEach(() => {
  useLastRequestStore.setState({ byTaskId: {} });
});

afterEach(cleanup);

describe("the Session summary panel", () => {
  it("says where the task works", async () => {
    await renderPanel([], "covered");

    expect(screen.getByTestId("task-workspace-summary").textContent).toBe(
      "task-1 on host-1",
    );
  });

  it.each([
    ["Idle", IDLE, IDLE],
    ["Waiting", IDLE, WAITING],
    ["Working", WAITING, WORKING],
    ["Failed", WORKING, FAILED],
    ["Needs you: a question", FAILED, ASKING],
    ["Needs you: approve an action", ASKING, NEEDS_APPROVAL],
  ])(
    "says %s when that is the most urgent state of the task's agents",
    async (words, calmer, urgent) => {
      await renderPanel([calmer, urgent, calmer], "covered");
      expect(
        within(screen.getByTestId("session-summary-state")).getByText(words),
      ).not.toBeNull();
    },
  );

  it("says nothing about the state of a task with no agents", async () => {
    await renderPanel([], "covered");
    expect(screen.queryByTestId("session-summary-state")).toBeNull();
  });

  it("calls a quiet task idle only when every machine's activity is known", async () => {
    await renderPanel([IDLE], "unserved");
    expect(screen.queryByTestId("session-summary-state")).toBeNull();
    cleanup();

    await renderPanel([IDLE, WORKING], "unserved");
    expect(
      within(screen.getByTestId("session-summary-state")).getByText("Working"),
    ).not.toBeNull();
  });
});
