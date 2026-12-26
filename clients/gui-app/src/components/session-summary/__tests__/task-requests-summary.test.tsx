import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TestRouterProvider } from "@/__tests__/with-test-router";
import {
  useLastRequestStore,
  type TaskRequests,
} from "@/stores/task-bots/last-request-store";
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

function remember(requests: Omit<TaskRequests, "recordedAt"> | null): void {
  useLastRequestStore.setState({
    byTaskId:
      requests === null ? {} : { [TASK]: { ...requests, recordedAt: 1 } },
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
  opened.calls = [];
  remember(null);
});

afterEach(cleanup);

describe("a task's requests", () => {
  it("shows the last request and what the task started with", async () => {
    remember({ request: REQUEST, startedWith: "Add CSV export" });
    await renderSummary(null);
    expect(screen.getByTestId("task-last-request").textContent).toContain(
      REQUEST.text,
    );
    expect(screen.getByTestId("task-started-with").textContent).toBe(
      "Started withAdd CSV export",
    );
  });

  it("leaves out the start when it is also the last request", async () => {
    remember({ request: REQUEST, startedWith: REQUEST.text });
    await renderSummary(null);
    expect(screen.getByText(REQUEST.text)).not.toBeNull();
    expect(screen.queryByTestId("task-started-with")).toBeNull();
  });

  it("shows the start alone while no request is known", async () => {
    remember({ request: null, startedWith: "Add CSV export" });
    await renderSummary(null);
    expect(screen.getByText("Add CSV export")).not.toBeNull();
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
