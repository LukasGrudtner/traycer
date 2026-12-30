/**
 * The note a bot keeps in a task: a document titled
 * {@link SESSION_NOTE_TITLE} with a `Goal` line and a `Where it stands` line.
 */
import * as Y from "yjs";
import { isRecord } from "@/lib/editor/prosemirror-json";

export const SESSION_NOTE_TITLE = "Session summary";

/** What the note says; a line it lacks is `null`. */
export interface SessionNote {
  readonly goal: string | null;
  readonly standing: string | null;
}

type NoteLine = keyof SessionNote;

interface Line {
  readonly text: string;
  readonly heading: boolean;
}

const LABELS: ReadonlyArray<readonly [NoteLine, RegExp]> = [
  ["goal", /^goal(?:\s*:|$)/iu],
  ["standing", /^where it stands(?:\s*:|$)/iu],
];

/**
 * Where one block holds two lines: a line break, or the second label, which a
 * note written without a blank line between them runs into the first.
 */
const LINE_BREAK = /\n|(?=where it stands\s*:)/iu;

/** The text of one block, without its marks; a line break inside it is kept. */
function blockText(block: Y.XmlElement): string {
  return block
    .toArray()
    .map((child) => {
      if (child instanceof Y.XmlElement) {
        return child.nodeName === "hardBreak" ? "\n" : "";
      }
      if (!(child instanceof Y.XmlText)) return "";
      const delta: unknown = child.toDelta();
      if (!Array.isArray(delta)) return "";
      return delta
        .map((operation: unknown) =>
          isRecord(operation) && typeof operation.insert === "string"
            ? operation.insert
            : "",
        )
        .join("");
    })
    .join("");
}

/** The document's lines in order, through its lists and quotes. */
function linesOf(parent: Y.XmlFragment | Y.XmlElement): Line[] {
  return parent.toArray().flatMap((child) => {
    if (!(child instanceof Y.XmlElement)) return [];
    const nested = child
      .toArray()
      .some(
        (inner) =>
          inner instanceof Y.XmlElement && inner.nodeName !== "hardBreak",
      );
    if (nested && child.nodeName !== "paragraph") return linesOf(child);
    return blockText(child)
      .split(LINE_BREAK)
      .map((text) => text.trim())
      .filter((text) => text !== "")
      .map((text) => ({ text, heading: child.nodeName === "heading" }));
  });
}

/**
 * The note in a document's body, or `null` when it has neither line. A label
 * takes the rest of its line, or the line under it when it stands alone, as a
 * heading over its text does.
 */
export function readSessionNote(body: Y.XmlFragment): SessionNote | null {
  const found: Record<NoteLine, string | null> = {
    goal: null,
    standing: null,
  };
  let awaited: NoteLine | null = null;
  for (const line of linesOf(body)) {
    const label = LABELS.find(([, pattern]) => pattern.test(line.text));
    if (label === undefined) {
      if (awaited !== null && !line.heading) found[awaited] = line.text;
      awaited = null;
      continue;
    }
    const [name, pattern] = label;
    const rest = line.text.replace(pattern, "").trim();
    if (rest !== "") found[name] = rest;
    awaited = rest === "" ? name : null;
  }
  return found.goal === null && found.standing === null ? null : found;
}
