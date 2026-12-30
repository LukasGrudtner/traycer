import "../../../../__tests__/test-browser-apis";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChatMessageAddedBlock } from "@/components/chat/chat-message-added-block";

afterEach(cleanup);

describe("ChatMessageAddedBlock", () => {
  it("folds an old message's project context to one row until opened", () => {
    render(
      <ChatMessageAddedBlock
        block={{
          kind: "project-context",
          label: "Project context: Storefront",
          text: "Use pnpm.",
        }}
      />,
    );
    const row = screen.getByRole("button", {
      name: "Project context: Storefront",
    });
    expect(screen.queryByText("Use pnpm.")).toBeNull();

    fireEvent.click(row);

    expect(screen.getByText("Use pnpm.")).not.toBeNull();
  });
});
