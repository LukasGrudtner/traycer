import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TestRouterProvider } from "@/__tests__/with-test-router";
import { useLastRequestStore } from "@/stores/task-bots/last-request-store";
import type { TaskBotState } from "@/components/task-bots/task-panel/task-bots-model";
import { sessionStateOf } from "../session-state";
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

type Signals = Pick<TaskBotState, "activity" | "failed" | "needsYou">;

const IDLE: Signals = { activity: "idle", failed: false, needsYou: null };
const WAITING: Signals = { ...IDLE, activity: "waiting" };
const WORKING: Signals = { ...IDLE, activity: "working" };
const FAILED: Signals = { ...IDLE, failed: true };
const ASKING: Signals = { ...IDLE, needsYou: "approval" };

async function renderPanel(
  bots: Parameters<typeof sessionStateOf>[0],
): Promise<void> {
  render(
    <TestRouterProvider>
      <SessionSummaryPanel
        epicId="task-1"
        state={sessionStateOf(bots)}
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
    await renderPanel([]);

    expect(screen.getByTestId("task-workspace-summary").textContent).toBe(
      "task-1 on host-1",
    );
  });

  it.each([
    ["Idle", IDLE, IDLE],
    ["Waiting", IDLE, WAITING],
    ["Working", WAITING, WORKING],
    ["Failed", WORKING, FAILED],
    ["Needs you: approve an action", FAILED, ASKING],
  ])(
    "says %s when that is the most urgent state, on a bot or on a thread",
    async (words, calmer, urgent) => {
      await renderPanel([
        { state: calmer, threads: [] },
        { state: urgent, threads: [calmer] },
      ]);
      expect(screen.getByTestId("session-summary-state").textContent).toBe(
        words,
      );
      cleanup();

      await renderPanel([{ state: calmer, threads: [calmer, urgent] }]);
      expect(screen.getByTestId("session-summary-state").textContent).toBe(
        words,
      );
    },
  );

  it("says nothing about the state of a task with no bots", async () => {
    await renderPanel([]);
    expect(screen.queryByTestId("session-summary-state")).toBeNull();
  });
});
