import { describe, expect, it } from "vitest";
import { oldProjectContextBlock } from "@/lib/projects/__tests__/project-context-fixtures";
import { projectNameInContextBlock } from "@/lib/projects/project-context-block";

/** A block in the shape the 1.5 app wrote into a message. */
const BLOCK = oldProjectContextBlock("Storefront", "Use pnpm.");

describe("projectNameInContextBlock", () => {
  it("names the project an old message's block is for", () => {
    expect(projectNameInContextBlock(BLOCK)).toBe("Storefront");
  });

  it.each([
    {
      what: "an unclosed block",
      text: BLOCK.replace("\n</project-context>", ""),
    },
    {
      what: "tags with no project heading",
      text: "<project-context>\nhi\n</project-context>",
    },
    { what: "a mention of the tag", text: "what is <project-context>?" },
    {
      what: "a block with another inside it",
      text: oldProjectContextBlock("Storefront", BLOCK),
    },
  ])("does not read $what as a block", ({ text }) => {
    expect(projectNameInContextBlock(text)).toBeNull();
  });
});
