import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  FILE_ATTACHMENT_NODE_TYPE,
  fileAttachmentAttrsOf,
} from "@/lib/composer/file-attachments";
import {
  projectRepositories,
  type Project,
  type ProjectNote,
} from "@/lib/projects/project-model";

const PROJECT_CONTEXT_FILE_NAME = "project-context.md";
const PROJECT_CONTEXT_MAX_BYTES = 200 * 1024;

export interface ProjectContextFile {
  readonly fileName: string;
  readonly text: string;
}

/**
 * What a new task in `project` is told about it, as a Markdown file, or `null`
 * for a project with no description, instructions or included note. Over the
 * size limit, whole notes are left out from the end and named in a last line.
 */
export function buildProjectContextFile(
  project: Project,
): ProjectContextFile | null {
  const description = project.description.trim();
  const instructions = project.instructions.trim();
  const notes = project.notes.filter((note) => note.includeInNewTasks);
  if (description === "" && instructions === "" && notes.length === 0) {
    return null;
  }
  const head = [
    `# Project: ${project.name}`,
    description,
    section("Repositories", repositoryLines(project)),
    section("Instructions", instructions),
  ];
  const encoder = new TextEncoder();
  let kept = notes.length;
  let text = renderContext(head, notes, kept);
  while (kept > 0 && encoder.encode(text).length > PROJECT_CONTEXT_MAX_BYTES) {
    kept -= 1;
    text = renderContext(head, notes, kept);
  }
  return { fileName: PROJECT_CONTEXT_FILE_NAME, text };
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

function renderContext(
  head: ReadonlyArray<string>,
  notes: ReadonlyArray<ProjectNote>,
  kept: number,
): string {
  const noteBlocks = notes
    .slice(0, kept)
    .map((note) => `### ${noteTitle(note)}\n\n${note.body.trim()}`);
  const leftOut = notes.slice(kept).map(noteTitle);
  const blocks = [
    ...head,
    section("Notes", noteBlocks.join("\n\n")),
    leftOut.length === 0
      ? ""
      : `Notes left out to keep this file small: ${leftOut.join(", ")}`,
  ];
  return `${blocks.filter((block) => block !== "").join("\n\n")}\n`;
}

/**
 * The node ids of the context file the app attached, told apart by name and
 * content hash: a file of the same name the person attached is not one.
 */
export function projectContextNodeIds(
  content: JsonContent,
  hash: string,
): ReadonlyArray<string> {
  const id = contextNodeId(content, hash);
  if (id !== null) return [id];
  return (content.content ?? []).flatMap((child) =>
    projectContextNodeIds(child, hash),
  );
}

/**
 * `content` without the context file the app attached: what the person put in
 * the draft. The same object when there is none to leave out.
 */
export function contentWithoutProjectContext(
  content: JsonContent,
  hash: string | null,
): JsonContent {
  if (hash === null || projectContextNodeIds(content, hash).length === 0) {
    return content;
  }
  return {
    ...content,
    content: (content.content ?? [])
      .filter((child) => contextNodeId(child, hash) === null)
      .map((child) => contentWithoutProjectContext(child, hash)),
  };
}

/** The hash of the first attached file that carries the context's name. */
export function contextFileHashIn(content: JsonContent): string | null {
  if (content.type === FILE_ATTACHMENT_NODE_TYPE) {
    const attrs = fileAttachmentAttrsOf(content.attrs);
    if (attrs?.fileName === PROJECT_CONTEXT_FILE_NAME) return attrs.hash;
  }
  for (const child of content.content ?? []) {
    const hash = contextFileHashIn(child);
    if (hash !== null) return hash;
  }
  return null;
}

function contextNodeId(node: JsonContent, hash: string): string | null {
  if (node.type !== FILE_ATTACHMENT_NODE_TYPE) return null;
  const attrs = fileAttachmentAttrsOf(node.attrs);
  return attrs?.fileName === PROJECT_CONTEXT_FILE_NAME && attrs.hash === hash
    ? attrs.id
    : null;
}
