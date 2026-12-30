import type { JsonContent } from "@traycer/protocol/common/registry";

/**
 * Messages sent by an earlier build carry a project's context as a paragraph of
 * the message itself. It is read here only to be left out: context is now sent
 * as a file.
 */
export interface ProjectContextSplit {
  readonly projectName: string;
  readonly text: string;
  /** The message without the block. */
  readonly rest: JsonContent;
}

const OPEN_TAG = "<project-context>";
const CLOSE_TAG = "</project-context>";
const NAME_PREFIX = "# Project: ";
/** Either tag, as the start of one: what no line of a block's body may hold. */
const TAG_START = /<(?=\/?project-context)/i;

export function projectContextFoldLabel(projectName: string): string {
  return `Project context: ${projectName}`;
}

/** A sent message as the person wrote it: without the context block. */
export function withoutProjectContext(content: JsonContent): JsonContent {
  return splitProjectContext(content)?.rest ?? content;
}

/** A sent message's context block, and what is left as the person wrote it. */
export function splitSentContent(content: JsonContent | null): {
  readonly context: ProjectContextSplit | null;
  readonly typed: JsonContent | null;
} {
  const context = content === null ? null : splitProjectContext(content);
  return { context, typed: context?.rest ?? content };
}

/**
 * Takes the context block off a message, or `null` when it carries none. Only
 * a whole first or last paragraph in the block's own shape counts.
 */
export function splitProjectContext(
  content: JsonContent,
): ProjectContextSplit | null {
  const nodes = content.content ?? [];
  let last = nodes.length - 1;
  while (last > 0 && isEmptyParagraph(nodes[last])) last -= 1;
  for (const index of [0, last]) {
    const node = nodes.at(index);
    if (node === undefined) continue;
    const block = readBlock(node);
    if (block === null) continue;
    return {
      ...block,
      rest: { ...content, content: nodes.filter((_, at) => at !== index) },
    };
  }
  return null;
}

function readBlock(
  node: JsonContent,
): { readonly projectName: string; readonly text: string } | null {
  const text = paragraphLines(node);
  if (text === null) return null;
  const lines = text.split("\n");
  const [open, intro, gap, heading] = lines;
  if (
    open !== OPEN_TAG ||
    lines.length < 5 ||
    intro === "" ||
    gap !== "" ||
    !heading.startsWith(NAME_PREFIX) ||
    lines.at(-1) !== CLOSE_TAG ||
    lines.slice(1, -1).join("\n").search(TAG_START) !== -1
  ) {
    return null;
  }
  return { projectName: heading.slice(NAME_PREFIX.length), text };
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

function isEmptyParagraph(node: JsonContent): boolean {
  return node.type === "paragraph" && (node.content ?? []).length === 0;
}
