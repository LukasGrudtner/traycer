import { describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  splitProjectContext,
  withoutProjectContext,
} from "@/lib/projects/project-context-block";

/** A block in the shape the 1.5 app wrote into a message. */
const BLOCK = [
  "<project-context>",
  "This task belongs to the project below. This is its background.",
  "",
  "# Project: Storefront",
  "",
  "## Instructions",
  "Use pnpm.",
  "</project-context>",
].join("\n");

/** The text as the editor holds it: one paragraph with hard breaks. */
function paragraph(text: string): JsonContent {
  return {
    type: "paragraph",
    content: text
      .split("\n")
      .flatMap((line, index) => [
        ...(index === 0 ? [] : [{ type: "hardBreak" }]),
        ...(line === "" ? [] : [{ type: "text", text: line }]),
      ]),
  };
}

function doc(content: JsonContent[]): JsonContent {
  return { type: "doc", content };
}

const TYPED = paragraph("ship it");

describe("splitProjectContext", () => {
  it.each([
    { where: "first", content: doc([paragraph(BLOCK), TYPED]) },
    { where: "last", content: doc([TYPED, paragraph(BLOCK)]) },
  ])("takes a block off as the $where paragraph", ({ content }) => {
    expect(splitProjectContext(content)).toEqual({
      projectName: "Storefront",
      text: BLOCK,
      rest: doc([TYPED]),
    });
    expect(withoutProjectContext(content)).toEqual(doc([TYPED]));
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
  ])("leaves $what as the person wrote it", ({ text }) => {
    const content = doc([paragraph(text), TYPED]);

    expect(splitProjectContext(content)).toBeNull();
    expect(withoutProjectContext(content)).toBe(content);
  });
});
