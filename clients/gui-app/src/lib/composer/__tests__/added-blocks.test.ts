import { describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  carriesMainChatRole,
  changingAroundAddedBlocks,
  projectContextNameIn,
  splitAddedBlocks,
  withAddedBlocks,
  withMainChatRoleBlock,
  withoutAddedBlocks,
} from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildMainChatRoleBlock } from "@/lib/projects/main-chat-role";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";

function built(block: string | null): string {
  if (block === null) throw new Error("expected a block");
  return block;
}

const CONTEXT = built(
  buildProjectContextBlock(projectFixture({ instructions: "Use pnpm." })),
);
const INSTRUCTIONS = built(buildTaskInstructionsBlock(true));
const ROLE = buildMainChatRoleBlock({
  project: projectFixture({}),
  agentId: "chat-main",
  labelNames: [],
  folderNames: [],
});
/** A context block a person pasted: another project's than the send's. */
const PASTED_CONTEXT = built(
  buildProjectContextBlock(projectFixture({ instructions: "Use bun." })),
);
/** A person's own tags, without the line Traycer's block has under the first. */
const OWN_TAGS = "<task-instructions>\nUse tabs.\n</task-instructions>";

function paragraph(text: string): JsonContent {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function doc(content: JsonContent[]): JsonContent {
  return { type: "doc", content };
}

const MESSAGE = doc([paragraph("ship it")]);

/** `text` as the paragraph a block is added as, which a paste keeps. */
function pasted(text: string): JsonContent {
  const node = withAddedBlocks(doc([]), [text]).content?.[0];
  if (node === undefined) throw new Error("expected a paragraph");
  return node;
}

function found(content: JsonContent) {
  return splitAddedBlocks(content).blocks;
}

const PROJECT_BLOCK = {
  kind: "project-context",
  label: "Project context: Project A",
  text: CONTEXT,
};
const INSTRUCTION_BLOCK = {
  kind: "task-instructions",
  label: "Task instructions",
  text: INSTRUCTIONS,
};

const ROLE_BLOCK = {
  kind: "main-chat-role",
  label: "Main chat role",
  text: ROLE,
};

const CASES = [
  {
    carrying: "both blocks",
    texts: [CONTEXT, INSTRUCTIONS],
    blocks: [PROJECT_BLOCK, INSTRUCTION_BLOCK],
    projectName: "Project A",
  },
  {
    carrying: "the instruction block alone",
    texts: [null, INSTRUCTIONS],
    blocks: [INSTRUCTION_BLOCK],
    projectName: null,
  },
  {
    carrying: "the project context alone",
    texts: [CONTEXT, null],
    blocks: [PROJECT_BLOCK],
    projectName: "Project A",
  },
  {
    carrying: "all three blocks",
    texts: [CONTEXT, INSTRUCTIONS, ROLE],
    blocks: [PROJECT_BLOCK, INSTRUCTION_BLOCK, ROLE_BLOCK],
    projectName: "Project A",
  },
  {
    carrying: "the main chat role alone",
    texts: [ROLE],
    blocks: [ROLE_BLOCK],
    projectName: null,
  },
];

describe.each(CASES)(
  "a message carrying $carrying",
  ({ texts, blocks, projectName }) => {
    it("leads with the blocks in order, and takes them off again", () => {
      const sent = withAddedBlocks(MESSAGE, texts);

      expect(sent.content?.at(-1)).toEqual(paragraph("ship it"));
      expect(sent.content).toHaveLength(blocks.length + 1);
      expect(found(sent)).toEqual(blocks);
      expect(withoutAddedBlocks(sent)).toEqual(MESSAGE);
      expect(projectContextNameIn(sent)).toBe(projectName);
    });

    it.each([
      { opens: "a command", first: "/review the diff" },
      { opens: "a skill", first: "$deploy now" },
    ])("keeps $opens first, with the blocks after it", ({ first }) => {
      const message = doc([paragraph(first)]);

      const sent = withAddedBlocks(message, texts);
      // The empty paragraph an editor leaves at the end.
      const trailing = doc([...(sent.content ?? []), { type: "paragraph" }]);

      expect(sent.content?.[0]).toEqual(paragraph(first));
      expect(found(sent)).toEqual(blocks);
      expect(withoutAddedBlocks(sent)).toEqual(message);
      expect(found(trailing)).toEqual(blocks);
    });

    it("changes the typed part and keeps the blocks where they are read from", () => {
      const addEnd = (typed: JsonContent): JsonContent =>
        doc([...(typed.content ?? []), paragraph("and test it")]);
      const command = doc([paragraph("/review")]);

      const changed = changingAroundAddedBlocks(
        withAddedBlocks(command, texts),
        addEnd,
      );

      expect(found(changed)).toEqual(blocks);
      expect(withoutAddedBlocks(changed)).toEqual(addEnd(command));
    });
  },
);

describe("withAddedBlocks", () => {
  it("leaves the message alone with nothing to add", () => {
    expect(withAddedBlocks(MESSAGE, [null, null])).toBe(MESSAGE);
  });

  it("adds its block without replacing one the person pasted", () => {
    const typed = withAddedBlocks(MESSAGE, [PASTED_CONTEXT]);

    const sent = withAddedBlocks(typed, [CONTEXT]);

    expect(found(sent).map((block) => block.text)).toEqual([CONTEXT]);
    expect(withoutAddedBlocks(sent)).toEqual(typed);
  });
});

describe.each([
  { opens: "plain text", first: "ship it" },
  { opens: "a command", first: "/review the diff" },
])("withMainChatRoleBlock on a message opening with $opens", ({ first }) => {
  it("adds the role after a block already there", () => {
    const message = doc([paragraph(first)]);

    const sent = withMainChatRoleBlock(
      withAddedBlocks(message, [CONTEXT]),
      ROLE,
    );

    expect(found(sent)).toEqual([PROJECT_BLOCK, ROLE_BLOCK]);
    expect(withoutAddedBlocks(sent)).toEqual(message);
    expect(carriesMainChatRole(sent)).toBe(true);
  });
});

describe("a run of added blocks ends at a repeat or a block out of order", () => {
  const command = paragraph("/review the diff");
  const text = paragraph("ship it");

  it.each([
    {
      shape: "a pasted context after both added blocks",
      person: [pasted(PASTED_CONTEXT), text],
      added: [CONTEXT, INSTRUCTIONS],
    },
    {
      shape: "a pasted context after the added instructions",
      person: [pasted(PASTED_CONTEXT), text],
      added: [null, INSTRUCTIONS],
    },
    {
      shape: "a pasted context ending a command, before both added blocks",
      person: [command, pasted(PASTED_CONTEXT)],
      added: [CONTEXT, INSTRUCTIONS],
    },
    {
      shape: "pasted instructions ending a command, before an added context",
      person: [command, text, pasted(INSTRUCTIONS)],
      added: [CONTEXT, null],
    },
  ])("keeps $shape", ({ person, added }) => {
    const message = doc(person);

    const sent = withAddedBlocks(message, added);

    expect(found(sent).map((block) => block.text)).toEqual(
      added.filter((block) => block !== null),
    );
    expect(withoutAddedBlocks(sent)).toEqual(message);
  });
});

describe("splitAddedBlocks", () => {
  it.each([
    {
      shape: "a person's own task-instructions tags",
      content: doc([pasted(OWN_TAGS), paragraph("ship it")]),
    },
    {
      shape: "a block between two paragraphs",
      content: doc([
        paragraph("before"),
        paragraph(INSTRUCTIONS),
        paragraph("after"),
      ]),
    },
    {
      shape: "a block in a quote",
      content: doc([
        { type: "blockquote", content: [paragraph(INSTRUCTIONS)] },
      ]),
    },
    {
      shape: "text after the closing tag",
      content: doc([paragraph(`${INSTRUCTIONS}\nand more`)]),
    },
    {
      shape: "two instruction blocks in one paragraph",
      content: doc([paragraph(`${INSTRUCTIONS}\n${INSTRUCTIONS}`)]),
    },
  ])("takes nothing from $shape", ({ content }) => {
    expect(splitAddedBlocks(content)).toEqual({ blocks: [], rest: content });
  });
});

describe("a message with no added block", () => {
  it("is changed as it is", () => {
    const change = (typed: JsonContent): JsonContent =>
      doc([...(typed.content ?? []), paragraph("and test it")]);

    expect(changingAroundAddedBlocks(MESSAGE, change)).toEqual(change(MESSAGE));
  });
});
