import "../../../../__tests__/test-browser-apis";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChatMessageProjectContext } from "@/components/chat/chat-message-project-context";

afterEach(cleanup);

describe("ChatMessageProjectContext", () => {
  it("folds an old message's project context to one row until opened", () => {
    render(
      <ChatMessageProjectContext
        context={{
          projectName: "Storefront",
          text: "Use pnpm.",
          rest: { type: "doc", content: [] },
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
