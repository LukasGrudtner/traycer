import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TestRouterProvider } from "@/__tests__/with-test-router";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useLastRequestStore } from "@/stores/task-bots/last-request-store";
import { TaskHoverCard } from "../task-hover-card";
import { chatProjection, coolAllEpics, warmEpic } from "./warm-epic-fixture";

/** The card's summary of the person's last request, for an open and a closed task. */

const TASK = "task-last-request";

vi.mock("@/hooks/chats/use-cloud-chat-queries", () => ({
  useCloudChatViewerId: () => "owner-1",
}));
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "test-host",
}));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => ({}),
}));
// The closed task's bots never arrive, so its card is still loading.
vi.mock("@/hooks/host/use-host-query", () => ({
  useHostQuery: () => ({
    data: undefined,
    isError: false,
    fetchStatus: "fetching",
  }),
}));
vi.mock("../task-card-status", () => ({ TaskCardStatus: () => null }));

beforeEach(() => {
  useLastRequestStore.setState({
    byTaskId: {
      [TASK]: {
        request: {
          chatId: "bot-1",
          hostId: "test-host",
          messageId: "message-1",
          at: Date.now(),
          text: "Keep the old export button",
        },
        startedWith: "Add CSV export",
        summary: null,
        recordedAt: 1,
        note: null,
        noteAt: 0,
      },
    },
  });
});

afterEach(() => {
  cleanup();
  coolAllEpics();
  useLastRequestStore.setState({ byTaskId: {} });
});

function renderCard(taskId: string): void {
  render(
    <TestRouterProvider>
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <TaskHoverCard
            task={{
              id: taskId,
              title: "A task",
              onOpen: () => undefined,
              servingHostId: null,
              tabId: "tab-1",
              factoryBadge: null,
              environmentName: null,
              counts: null,
              close: null,
            }}
          />
        </TooltipProvider>
      </QueryClientProvider>
    </TestRouterProvider>,
  );
}

function follows(earlier: HTMLElement, later: HTMLElement): boolean {
  return (
    (earlier.compareDocumentPosition(later) &
      Node.DOCUMENT_POSITION_FOLLOWING) !==
    0
  );
}

describe("the hover card's last request", () => {
  it("stands above an open task's bots", async () => {
    warmEpic(TASK, [
      chatProjection("bot-1", {
        title: "A bot",
        userId: "owner-1",
        hostId: "test-host",
        chatKind: "bot",
      }),
    ]);
    renderCard(TASK);
    const request = await screen.findByText("Keep the old export button");
    expect(follows(request, screen.getByTestId("task-hover-card-bot"))).toBe(
      true,
    );
  });

  it("shows for a closed task while its bots are still loading", async () => {
    renderCard(TASK);
    const request = await screen.findByText("Keep the old export button");
    expect(
      follows(request, screen.getByTestId("task-hover-card-loading")),
    ).toBe(true);
  });

  it("draws nothing for a task this device knows no request of", async () => {
    renderCard("another-task");
    await screen.findByTestId("task-hover-card-loading");
    expect(screen.queryByTestId("task-requests-summary")).toBeNull();
  });
});
