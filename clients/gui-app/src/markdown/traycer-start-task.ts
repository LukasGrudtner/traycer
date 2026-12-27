import {
  nextFenceState,
  parseTraycerNextStepsMarkdown,
  splitLines,
  stripBoundaryBlankLines,
  type TraycerNextStepsPart,
} from "@/markdown/traycer-next-steps";

const OPEN_TAG = "<TRAYCER_START_TASK>";
/** Short enough to hide the tag early, long enough to be no other markup. */
const MIN_ARRIVING_TAG_LENGTH = "<TRAY".length;
// Four spaces or more is left alone: a fence indented that far is not seen
// either, and its example must not read as a request.
const OPEN_LINE_PATTERN = /^ {0,3}<TRAYCER_START_TASK>[\t ]*$/;
const CLOSE_LINE_PATTERN = /^ {0,3}<\/TRAYCER_START_TASK>[\t ]*$/;

/** The task a start block asks for. */
export interface TraycerStartTask {
  readonly title: string;
  readonly branch: string | null;
  readonly labelNames: ReadonlyArray<string>;
  readonly folderNames: ReadonlyArray<string>;
  readonly brief: string;
}

export interface TraycerStartTaskPart {
  readonly kind: "start_task";
  readonly id: string;
  readonly task: TraycerStartTask;
}

/** A block the reply is still writing, once its title has arrived. */
export interface TraycerStartTaskWritingPart {
  readonly kind: "start_task_writing";
  /** The id the block keeps once it is closed. */
  readonly id: string;
  readonly title: string;
}

export type TraycerReplyPart =
  | TraycerNextStepsPart
  | TraycerStartTaskPart
  | TraycerStartTaskWritingPart;

/** One of a reply's start blocks, and where it is. */
export interface TraycerReplyStartTask {
  /** Counted over the whole reply: it names the request, with the reply's id. */
  readonly blockIndex: number;
  readonly textBlockId: string;
  readonly partId: string;
  readonly task: TraycerStartTask;
}

interface StartTaskBlock {
  readonly start: number;
  readonly end: number;
  readonly task: TraycerStartTask;
}

/** A block at the end of a streaming reply, with no closing tag yet. */
interface OpenStartTaskBlock {
  readonly start: number;
  /** `null` until it has arrived: nothing is painted for the block. */
  readonly title: string | null;
}

interface StartTaskBlocks {
  readonly closed: ReadonlyArray<StartTaskBlock>;
  readonly open: OpenStartTaskBlock | null;
}

const NO_START_TASK_BLOCKS: StartTaskBlocks = { closed: [], open: null };

/**
 * The parts `TextSegment` paints. `readStartTasks` is true only for the reply
 * of a project's main chat; anywhere else a start block is ordinary text.
 */
export function parseTraycerReplyMarkdown(
  markdown: string,
  isStreaming: boolean,
  readStartTasks: boolean,
): ReadonlyArray<TraycerReplyPart> {
  const { closed, open } = readStartTasks
    ? extractStartTaskBlocks(markdown, isStreaming)
    : NO_START_TASK_BLOCKS;
  if (closed.length === 0 && open === null) {
    return parseTraycerNextStepsMarkdown(markdown, isStreaming);
  }
  const parts: TraycerReplyPart[] = [];
  let cursor = 0;
  for (const block of closed) {
    parts.push(
      ...textParts(markdown.slice(cursor, block.start), cursor, false),
      { kind: "start_task", id: startTaskPartId(block), task: block.task },
    );
    cursor = block.end;
  }
  if (open === null) {
    parts.push(...textParts(markdown.slice(cursor), cursor, isStreaming));
    return parts;
  }
  parts.push(
    ...textParts(markdown.slice(cursor, open.start), cursor, false),
  );
  if (open.title !== null) {
    parts.push({
      kind: "start_task_writing",
      id: startTaskPartId(open),
      title: open.title,
    });
  }
  return parts;
}

/** A reply's start blocks, numbered across its text blocks in their order. */
export function readTraycerReplyStartTasks(
  textBlocks: ReadonlyArray<{
    readonly blockId: string;
    readonly markdown: string;
  }>,
): ReadonlyArray<TraycerReplyStartTask> {
  return textBlocks
    .flatMap((textBlock) =>
      extractStartTaskBlocks(textBlock.markdown, false).closed.map((block) => ({
        textBlockId: textBlock.blockId,
        partId: startTaskPartId(block),
        task: block.task,
      })),
    )
    .map((request, blockIndex) => ({ ...request, blockIndex }));
}

function startTaskPartId(block: { readonly start: number }): string {
  return `start:${block.start}`;
}

/** What lies between two start blocks, with ids that cannot repeat. */
function textParts(
  markdown: string,
  offset: number,
  isStreaming: boolean,
): ReadonlyArray<TraycerNextStepsPart> {
  if (markdown.trim().length === 0) return [];
  const parts = parseTraycerNextStepsMarkdown(markdown, isStreaming);
  if (offset === 0) return parts;
  return parts.map((part) => ({ ...part, id: `${offset}:${part.id}` }));
}

/**
 * The closed, well-formed start blocks outside code fences. A block still open
 * when the reply ends is text: a reply that was cut off would start a task with
 * half a brief. While the reply streams it is `open`, so that its tag and
 * header never show.
 */
function extractStartTaskBlocks(
  markdown: string,
  isStreaming: boolean,
): StartTaskBlocks {
  // While streaming, the tag itself may still be arriving.
  if (!isStreaming && !markdown.includes(OPEN_TAG)) return NO_START_TASK_BLOCKS;
  const blocks: StartTaskBlock[] = [];
  let fence: string | null = null;
  let open: { readonly start: number; readonly content: string[] } | null = null;

  for (const line of splitLines(markdown)) {
    if (fence === null && open === null && OPEN_LINE_PATTERN.test(line.text)) {
      open = { start: line.start, content: [] };
    } else if (
      fence === null &&
      open !== null &&
      CLOSE_LINE_PATTERN.test(line.text)
    ) {
      const task = readStartTask(open.content);
      if (task !== null) {
        blocks.push({ start: open.start, end: line.endWithNewline, task });
      }
      open = null;
    } else {
      open?.content.push(line.text);
      fence = nextFenceState(fence, line.text);
    }
  }
  if (!isStreaming) return { closed: blocks, open: null };
  if (open !== null) {
    const title = readOpenTitle(open.content, markdown.endsWith("\n"));
    return {
      closed: blocks,
      open: title === undefined ? null : { start: open.start, title },
    };
  }
  return {
    closed: blocks,
    open: fence === null ? arrivingOpenTag(markdown) : null,
  };
}

function arrivingOpenTag(markdown: string): OpenStartTaskBlock | null {
  const start = markdown.lastIndexOf("\n") + 1;
  const line = markdown.slice(start).replace(/^ {0,3}/, "");
  return line.length >= MIN_ARRIVING_TAG_LENGTH && OPEN_TAG.startsWith(line)
    ? { start, title: null }
    : null;
}

/**
 * The title of a block still being written: `null` while it has not arrived,
 * `undefined` once the header shows that this is no start block.
 */
function readOpenTitle(
  lines: ReadonlyArray<string>,
  lastLineEnded: boolean,
): string | null | undefined {
  const ended = lastLineEnded ? lines : lines.slice(0, -1);
  let title: string | null = null;
  let inHeader = false;
  for (const line of ended) {
    if (line.trim().length === 0) {
      if (inHeader) return title ?? undefined;
      continue;
    }
    inHeader = true;
    const field = headerField(line);
    if (field === null) return undefined;
    if (field.key === "title" && field.value.length > 0) title = field.value;
  }
  return title;
}

function headerField(
  line: string,
): { readonly key: string; readonly value: string } | null {
  const colon = line.indexOf(":");
  return colon <= 0
    ? null
    : {
        key: line.slice(0, colon).trim().toLowerCase(),
        value: line.slice(colon + 1).trim(),
      };
}

/** `key: value` lines, an empty line, then the brief. */
function readStartTask(
  lines: ReadonlyArray<string>,
): TraycerStartTask | null {
  const body = stripBoundaryBlankLines(lines.join("\n")).split("\n");
  const blank = body.findIndex((line) => line.trim().length === 0);
  if (blank < 0) return null;
  const header = new Map<string, string>();
  for (const line of body.slice(0, blank)) {
    const field = headerField(line);
    if (field === null) return null;
    header.set(field.key, field.value);
  }
  const title = header.get("title") ?? "";
  const brief = stripBoundaryBlankLines(body.slice(blank + 1).join("\n"));
  if (title.length === 0 || brief.length === 0) return null;
  const branch = header.get("branch") ?? "";
  return {
    title,
    branch: branch.length === 0 ? null : branch,
    labelNames: listValue(header.get("labels")),
    folderNames: listValue(header.get("folders")),
    brief,
  };
}

function listValue(value: string | undefined): ReadonlyArray<string> {
  return (value ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}
