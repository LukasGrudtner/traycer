import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TestRouterProvider } from "@/__tests__/with-test-router";
import {
  useLastRequestStore,
  type TaskRequests,
} from "@/stores/task-bots/last-request-store";
import { useSettingsStore } from "@/stores/settings/settings-store";
import { TaskRequestsSummary } from "../task-requests-summary";

const opened = vi.hoisted(() => ({ calls: [] as unknown[] }));

vi.mock("@/lib/chat-search/open-chat-search-result", () => ({
  openChatSearchResult: (_navigate: unknown, target: unknown) => {
    opened.calls.push(target);
  },
}));

const TASK = "task-1";
const REQUEST = {
  chatId: "chat-1",
  hostId: "host-1",
  messageId: "message-1",
  at: Date.now(),
  text: "Keep the old export button",
};

const SUMMARY = {
  goal: "Ship report export",
  request: "Asked to keep the old button",
  messageId: REQUEST.messageId,
};

type Remembered = Pick<TaskRequests, "request" | "startedWith">;

function remember(
  requests:
    | (Remembered & Partial<Pick<TaskRequests, "note" | "summary">>)
    | null,
): void {
  useLastRequestStore.setState({
    byTaskId:
      requests === null
        ? {}
        : {
            [TASK]: {
              note: null,
              summary: null,
              ...requests,
              recordedAt: 1,
              noteAt: 1,
            },
          },
  });
}

async function renderSummary(beforeOpen: (() => void) | null) {
  render(
    <TestRouterProvider>
      <TaskRequestsSummary
        taskId={TASK}
        place="section"
        hostId="host-1"
        beforeOpen={beforeOpen}
        whenUnknown={<p>Nothing known</p>}
      />
      <p>Drawn</p>
    </TestRouterProvider>,
  );
  await screen.findByText("Drawn");
}

beforeEach(() => {
  useSettingsStore.setState({ sessionSummariesEnabled: true });
  opened.calls = [];
  remember(null);
});

afterEach(() => {
  cleanup();
  useSettingsStore.setState({ sessionSummariesEnabled: true });
});

describe("a task's requests", () => {
  it("shows the goal above the last request", async () => {
    remember({ request: REQUEST, startedWith: "Add CSV export" });
    await renderSummary(null);
    const goal = screen.getByTestId("task-goal");
    const request = screen.getByTestId("task-last-request");
    expect(goal.textContent).toBe("GoalAdd CSV export");
    expect(request.textContent).toContain("Your last request");
    expect(request.textContent).toContain(REQUEST.text);
    expect(goal.compareDocumentPosition(request)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("shows the note's goal and standing over the start and the request", async () => {
    remember({
      request: REQUEST,
      startedWith: "Add CSV export",
      note: { goal: "Export reports", standing: "Windows is left" },
    });
    await renderSummary(null);
    expect(screen.getByTestId("task-requests-summary").textContent).toContain(
      "GoalExport reportsWhere it standsWindows is leftYour last request",
    );
    expect(screen.queryByText("Add CSV export")).toBeNull();
  });

  it("keeps the start as the goal under a note that only says where it stands", async () => {
    remember({
      request: null,
      startedWith: "Add CSV export",
      note: { goal: null, standing: "Windows is left" },
    });
    await renderSummary(null);
    expect(screen.getByTestId("task-goal").textContent).toBe(
      "GoalAdd CSV export",
    );
    expect(screen.getByTestId("task-standing").textContent).toBe(
      "Where it standsWindows is left",
    );
  });

  it("shows one message once, as the goal, and still opens it", async () => {
    remember({ request: REQUEST, startedWith: REQUEST.text });
    await renderSummary(null);
    const row = screen.getByTestId("task-last-request");
    expect(row.textContent).toContain("Goal");
    expect(row.textContent).not.toContain("Your last request");
    expect(screen.queryByTestId("task-goal")).toBeNull();
    fireEvent.click(row);
    expect(opened.calls).toHaveLength(1);
  });

  it("reads the written goal and sentence over the start and the message", async () => {
    remember({
      request: REQUEST,
      startedWith: "Add CSV export",
      summary: SUMMARY,
    });
    await renderSummary(null);
    expect(screen.getByTestId("task-goal").textContent).toBe(
      `Goal${SUMMARY.goal}`,
    );
    const row = screen.getByTestId("task-last-request").textContent;
    expect(row).toContain(SUMMARY.request);
    expect(row).not.toContain(REQUEST.text);
    expect(screen.queryByTestId("task-standing")).toBeNull();
  });

  it("keeps the note's goal over the written one", async () => {
    remember({
      request: REQUEST,
      startedWith: "Add CSV export",
      summary: SUMMARY,
      note: { goal: "Export reports", standing: null },
    });
    await renderSummary(null);
    expect(screen.getByTestId("task-goal").textContent).toBe(
      "GoalExport reports",
    );
    expect(screen.getByTestId("task-last-request").textContent).toContain(
      SUMMARY.request,
    );
  });

  it("shows the message itself under a sentence written for an earlier one", async () => {
    remember({
      request: REQUEST,
      startedWith: null,
      summary: { ...SUMMARY, messageId: "message-0" },
    });
    await renderSummary(null);
    const row = screen.getByTestId("task-last-request").textContent;
    expect(row).toContain(REQUEST.text);
    expect(row).not.toContain(SUMMARY.request);
  });

  it("shows nothing Claude wrote while the setting is off", async () => {
    useSettingsStore.setState({ sessionSummariesEnabled: false });
    remember({
      request: REQUEST,
      startedWith: "Add CSV export",
      summary: SUMMARY,
    });
    await renderSummary(null);
    expect(screen.getByTestId("task-goal").textContent).toBe(
      "GoalAdd CSV export",
    );
    expect(screen.getByTestId("task-last-request").textContent).toContain(
      REQUEST.text,
    );
    expect(screen.queryByText(SUMMARY.request)).toBeNull();
  });

  it("shows the goal alone while no request is known", async () => {
    remember({ request: null, startedWith: "Add CSV export" });
    await renderSummary(null);
    expect(screen.getByTestId("task-goal").textContent).toBe(
      "GoalAdd CSV export",
    );
    expect(screen.queryByTestId("task-last-request")).toBeNull();
  });

  it("names a request that is only an image or a file", async () => {
    remember({ request: { ...REQUEST, text: "" }, startedWith: null });
    await renderSummary(null);
    expect(screen.getByText("Image or file, no text")).not.toBeNull();
  });

  it.each([
    ["the task has no entry", null],
    ["its request was withdrawn", { request: null, startedWith: null }],
  ])("draws the caller's words when %s", async (_why, requests) => {
    remember(requests);
    await renderSummary(null);
    expect(screen.getByText("Nothing known")).not.toBeNull();
  });

  it("opens the request's chat at that message, after the surface's own step", async () => {
    const beforeOpen = vi.fn(() => {
      expect(opened.calls).toEqual([]);
    });
    remember({ request: REQUEST, startedWith: null });
    await renderSummary(beforeOpen);
    fireEvent.click(screen.getByTestId("task-last-request"));
    expect(beforeOpen).toHaveBeenCalledOnce();
    expect(opened.calls).toEqual([
      {
        hostId: "host-1",
        epicId: TASK,
        chatId: "chat-1",
        messageId: "message-1",
      },
    ]);
  });
});
