/**
 * The blocks Traycer adds to a message beside what a person typed. Each is a
 * whole paragraph in its own tags, and counts only in a run of them at the
 * start of the message, or at its end, holding each kind at most once in
 * {@link KNOWN_BLOCKS}' order. A repeat or a block out of that order ends the
 * run and is the person's text.
 */
import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  extractPlainTextFromComposerJSONContent,
  parseLeadingSlashCommand,
} from "@/lib/composer/tiptap-json-content";
import {
  isMainChatRoleBlock,
  MAIN_CHAT_ROLE_LABEL,
} from "@/lib/projects/main-chat-role";
import {
  isTaskInstructionsBlock,
  TASK_INSTRUCTIONS_LABEL,
} from "@/lib/composer/task-instructions-block";
import {
  projectContextFoldLabel,
  projectNameInContextBlock,
} from "@/lib/projects/project-context-block";
import {
  isStartedTaskBlock,
  STARTED_TASK_LABEL,
} from "@/lib/projects/started-task-block";

type AddedBlockKind =
  | "project-context"
  | "started-task"
  | "task-instructions"
  | "main-chat-role";

export interface AddedBlock {
  readonly kind: AddedBlockKind;
  /** What the transcript's closed row reads. */
  readonly label: string;
  readonly text: string;
}

interface KnownBlock {
  readonly kind: AddedBlockKind;
  /** The name of the tags around it. */
  readonly tag: string;
  /** The fold label of `text` read as this kind, or `null` when it is not one. */
  readonly label: (text: string) => string | null;
}

/**
 * In the order blocks are added to a message, which reading relies on: a new
 * kind goes where it is added.
 */
const KNOWN_BLOCKS: ReadonlyArray<KnownBlock> = [
  {
    kind: "project-context",
    tag: "project-context",
    label: (text) => {
      const name = projectNameInContextBlock(text);
      return name === null ? null : projectContextFoldLabel(name);
    },
  },
  {
    kind: "started-task",
    tag: "traycer-started-task",
    label: (text) => (isStartedTaskBlock(text) ? STARTED_TASK_LABEL : null),
  },
  {
    kind: "task-instructions",
    tag: "task-instructions",
    label: (text) =>
      isTaskInstructionsBlock(text) ? TASK_INSTRUCTIONS_LABEL : null,
  },
  {
    kind: "main-chat-role",
    tag: "traycer-main-chat",
    label: (text) => (isMainChatRoleBlock(text) ? MAIN_CHAT_ROLE_LABEL : null),
  },
];

/** The `<` that starts any block's tag, opening or closing. */
const ANY_TAG_START = new RegExp(
  `<(?=/?(?:${KNOWN_BLOCKS.map((known) => known.tag).join("|")}))`,
  "gi",
);

interface AddedBlocksSplit {
  readonly blocks: ReadonlyArray<AddedBlock>;
  /** The message without them: the person's part. */
  readonly rest: JsonContent;
}

export function splitAddedBlocks(content: JsonContent): AddedBlocksSplit {
  const nodes = content.content ?? [];
  const found = nodes.map(readBlock);
  let start = 0;
  let end = 0;
  while (
    end < found.length &&
    isNextInRun(found[end], end === 0 ? null : found[end - 1])
  ) {
    end += 1;
  }
  if (end === 0) {
    end = nodes.length;
    while (end > 0 && isEmptyParagraph(nodes[end - 1])) end -= 1;
    start = end;
    // Backwards from the end, so each must come before the one after it.
    while (
      start > 0 &&
      isPreviousInRun(found[start - 1], start === end ? null : found[start])
    ) {
      start -= 1;
    }
  }
  const blocks = found.slice(start, end).flatMap((block) => block ?? []);
  if (blocks.length === 0) return { blocks, rest: content };
  return {
    blocks,
    rest: {
      ...content,
      content: [...nodes.slice(0, start), ...nodes.slice(end)],
    },
  };
}

/**
 * `content` with each block of `texts` added as a paragraph of its own, in
 * that order. They lead, except before a message that opens with a command or
 * skill, which has to stay first to be read as one. What a person typed is
 * never replaced, so `content` must not be carrying blocks that were added for
 * an earlier send.
 */
export function withAddedBlocks(
  content: JsonContent,
  texts: ReadonlyArray<string | null>,
): JsonContent {
  const paragraphs = texts.flatMap((text) =>
    text === null ? [] : [paragraphOfLines(text)],
  );
  if (paragraphs.length === 0) return content;
  const nodes = content.content ?? [];
  const opensWithCommand =
    parseLeadingSlashCommand(
      extractPlainTextFromComposerJSONContent(content),
    ) !== null;
  return {
    ...content,
    content: opensWithCommand
      ? [...nodes, ...paragraphs]
      : [...paragraphs, ...nodes],
  };
}

/**
 * A message of `blocks` and then `text`, which an agent wrote rather than the
 * person. It stays plain text: no tag in it can end or imitate a block, and it
 * holds no mention. `blocks` must name at least one, so the text never opens
 * the message, where it could be read as a command.
 */
export function addedBlocksThenPlainText(
  blocks: ReadonlyArray<string | null>,
  text: string,
): JsonContent {
  const led = withAddedBlocks({ type: "doc", content: [] }, blocks);
  const plain = text.replace(/\r\n?/g, "\n").replace(ANY_TAG_START, "&lt;");
  return {
    ...led,
    content: [...(led.content ?? []), paragraphOfLines(plain)],
  };
}

/** A sent message as the person wrote it. */
export function withoutAddedBlocks(content: JsonContent): JsonContent {
  return splitAddedBlocks(content).rest;
}

/**
 * `change` made to the person's part of a sent message, with its blocks still
 * where they are read from.
 */
export function changingAroundAddedBlocks(
  content: JsonContent,
  change: (typed: JsonContent) => JsonContent,
): JsonContent {
  const split = splitAddedBlocks(content);
  return withAddedBlocks(
    change(split.rest),
    split.blocks.map((block) => block.text),
  );
}

export function carriesMainChatRole(content: JsonContent): boolean {
  return splitAddedBlocks(content).blocks.some(
    (block) => block.kind === "main-chat-role",
  );
}

/**
 * `content` with the main chat's role among the blocks it already has. The
 * role is last in {@link KNOWN_BLOCKS}, so it goes after them.
 */
export function withMainChatRoleBlock(
  content: JsonContent,
  role: string,
): JsonContent {
  const split = splitAddedBlocks(content);
  return withAddedBlocks(split.rest, [
    ...split.blocks.map((block) => block.text),
    role,
  ]);
}

/**
 * `content` with the main chat role `earlier` carries, if any: an edit of a
 * message the agent has not read yet must not drop it.
 */
export function keepingMainChatRole(
  content: JsonContent,
  earlier: JsonContent,
): JsonContent {
  const role = splitAddedBlocks(earlier).blocks.find(
    (block) => block.kind === "main-chat-role",
  );
  return role === undefined
    ? content
    : withMainChatRoleBlock(content, role.text);
}

/** The name of the project whose context `content` carries, or `null`. */
export function projectContextNameIn(content: JsonContent): string | null {
  const block = splitAddedBlocks(content).blocks.find(
    (added) => added.kind === "project-context",
  );
  return block === undefined ? null : projectNameInContextBlock(block.text);
}

function placeOf(block: AddedBlock): number {
  return KNOWN_BLOCKS.findIndex((known) => known.kind === block.kind);
}

/** Whether `block` carries on a run read forwards that `last` ends. */
function isNextInRun(
  block: AddedBlock | null,
  last: AddedBlock | null,
): boolean {
  return block !== null && (last === null || placeOf(block) > placeOf(last));
}

/** Whether `block` carries on a run read backwards that `first` starts. */
function isPreviousInRun(
  block: AddedBlock | null,
  first: AddedBlock | null,
): boolean {
  return block !== null && (first === null || placeOf(block) < placeOf(first));
}

function readBlock(node: JsonContent): AddedBlock | null {
  const text = paragraphLines(node);
  if (text === null) return null;
  for (const known of KNOWN_BLOCKS) {
    const label = known.label(text);
    if (label !== null) return { kind: known.kind, label, text };
  }
  return null;
}

/** The text of a paragraph of text and line breaks, else `null`. */
function paragraphLines(node: JsonContent): string | null {
  if (node.type !== "paragraph") return null;
  const children = node.content ?? [];
  const isPlain = children.every(
    (child) => child.type === "text" || child.type === "hardBreak",
  );
  if (!isPlain) return null;
  return children
    .map((child) => (child.type === "hardBreak" ? "\n" : (child.text ?? "")))
    .join("");
}

function paragraphOfLines(text: string): JsonContent {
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

function isEmptyParagraph(node: JsonContent): boolean {
  return node.type === "paragraph" && (node.content ?? []).length === 0;
}
