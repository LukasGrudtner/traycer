import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  extractPlainTextFromComposerJSONContent,
  parseLeadingSlashCommand,
} from "@/lib/composer/tiptap-json-content";
import {
  projectRepositories,
  type Project,
  type ProjectNote,
} from "@/lib/projects/project-model";

const OPEN_TAG = "<project-context>";
const CLOSE_TAG = "</project-context>";
const INTRO = "This task belongs to the project below. This is its background.";
const NAME_PREFIX = "# Project: ";
const MAX_BYTES = 200 * 1024;
/** Either tag, as the start of one: what no line of a block's body may hold. */
const TAG_START = /<(?=\/?project-context)/gi;

export const PROJECT_CONTEXT_LABEL = "Project context";

export function projectContextFoldLabel(projectName: string): string {
  return `${PROJECT_CONTEXT_LABEL}: ${projectName}`;
}

/**
 * What a new task in `project` is told about it, or `null` for a project with
 * no description, instructions or included note. Over the size limit, whole
 * notes are left out from the end and named in a last line.
 */
export function buildProjectContextBlock(project: Project): string | null {
  const description = project.description.trim();
  const instructions = project.instructions.trim();
  const notes = project.notes.filter((note) => note.includeInNewTasks);
  if (description === "" && instructions === "" && notes.length === 0) {
    return null;
  }
  const head = [
    `${NAME_PREFIX}${project.name}`,
    description,
    section("Repositories", repositoryLines(project)),
    section("Instructions", instructions),
  ];
  const encoder = new TextEncoder();
  let kept = notes.length;
  let block = renderBlock(head, notes, kept);
  while (kept > 0 && encoder.encode(block).length > MAX_BYTES) {
    kept -= 1;
    block = renderBlock(head, notes, kept);
  }
  return block;
}

/**
 * `content` with `block` added as a paragraph of its own. The block leads,
 * except before a message that opens with a command or skill, which has to
 * stay first to be read as one. What a person typed is never replaced, so
 * `content` must not be carrying a block that was added for an earlier send.
 */
export function withProjectContext(
  content: JsonContent,
  block: string | null,
): JsonContent {
  if (block === null) return content;
  const nodes = content.content ?? [];
  const paragraph = paragraphOfLines(block);
  const opensWithCommand =
    parseLeadingSlashCommand(
      extractPlainTextFromComposerJSONContent(content),
    ) !== null;
  return {
    ...content,
    content: opensWithCommand ? [...nodes, paragraph] : [paragraph, ...nodes],
  };
}

/** A sent message as the person wrote it: without the context block. */
export function withoutProjectContext(content: JsonContent): JsonContent {
  return splitProjectContext(content)?.rest ?? content;
}

/**
 * `change` made to the person's part of a sent message, with its block still
 * where it is read from.
 */
export function changingAroundProjectContext(
  content: JsonContent,
  change: (typed: JsonContent) => JsonContent,
): JsonContent {
  const split = splitProjectContext(content);
  return split === null
    ? change(content)
    : withProjectContext(change(split.rest), split.text);
}

export interface ProjectContextSplit {
  readonly projectName: string;
  readonly text: string;
  /** The message without the block. */
  readonly rest: JsonContent;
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

/** `owner/repo` lines, or the folders' names when no repository is known. */
function repositoryLines(project: Project): string {
  const repositories = projectRepositories(project);
  const names =
    repositories.length === 0
      ? project.folders.map((folder) => folder.name)
      : repositories.map((repo) => `${repo.owner}/${repo.repo}`);
  return names.map((name) => `- ${name}`).join("\n");
}

function section(heading: string, body: string): string {
  return body === "" ? "" : `## ${heading}\n\n${body}`;
}

function noteTitle(note: ProjectNote): string {
  const title = note.title.trim();
  return title === "" ? "Untitled note" : title;
}

function renderBlock(
  head: ReadonlyArray<string>,
  notes: ReadonlyArray<ProjectNote>,
  kept: number,
): string {
  const noteSections = notes
    .slice(0, kept)
    .map((note) => `### ${noteTitle(note)}\n\n${note.body.trim()}`);
  const leftOut = notes.slice(kept).map(noteTitle);
  const body = [
    INTRO,
    ...head,
    section("Notes", noteSections.join("\n\n")),
    leftOut.length === 0
      ? ""
      : `Notes left out because the project context is too long: ${leftOut.join(", ")}`,
  ]
    .filter((part) => part !== "")
    .join("\n\n")
    .replace(/\r\n?/g, "\n")
    .replace(TAG_START, "&lt;");
  return `${OPEN_TAG}\n${body}\n${CLOSE_TAG}`;
}
