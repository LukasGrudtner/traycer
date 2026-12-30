/**
 * Messages sent by an earlier build carry a project's context as a paragraph of
 * the message itself. It is read here only to be folded or left out: context is
 * now sent as a file.
 */
const OPEN_TAG = "<project-context>";
const CLOSE_TAG = "</project-context>";
const NAME_PREFIX = "# Project: ";
/** Either tag, as the start of one: what no line of a block's body may hold. */
const TAG_START = /<(?=\/?project-context)/i;

export function projectContextFoldLabel(projectName: string): string {
  return `Project context: ${projectName}`;
}

/**
 * The project `text` carries the context of, or `null` when `text`, a whole
 * paragraph, is not a context block.
 */
export function projectNameInContextBlock(text: string): string | null {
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
  return heading.slice(NAME_PREFIX.length);
}
