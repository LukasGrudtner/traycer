import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readSessionNote } from "../session-note";

/** A body of blocks: `## ` makes a heading, anything else a paragraph. */
function body(blocks: ReadonlyArray<string>): Y.XmlFragment {
  const fragment = new Y.Doc().getXmlFragment("body");
  fragment.insert(
    0,
    blocks.map((block) => {
      const heading = block.startsWith("## ");
      const element = new Y.XmlElement(heading ? "heading" : "paragraph");
      element.insert(0, [new Y.XmlText(heading ? block.slice(3) : block)]);
      return element;
    }),
  );
  return fragment;
}

describe("a task's note", () => {
  it.each([
    [
      "labelled lines",
      ["Goal: Export reports", "Where it stands: Windows is left"],
    ],
    [
      "headings over their text",
      [
        "## Goal",
        "Export reports",
        "## Where it stands",
        "Windows is left",
        "Other notes",
      ],
    ],
    [
      "two lines run together",
      ["Goal: Export reports Where it stands: Windows is left"],
    ],
  ])("is read from %s", (_shape, blocks) => {
    expect(readSessionNote(body(blocks))).toEqual({
      goal: "Export reports",
      standing: "Windows is left",
    });
  });

  it("reads the text of bold labels and of list items", () => {
    const fragment = new Y.Doc().getXmlFragment("body");
    const list = new Y.XmlElement("bulletList");
    const item = new Y.XmlElement("listItem");
    const paragraph = new Y.XmlElement("paragraph");
    const text = new Y.XmlText();
    paragraph.insert(0, [text]);
    item.insert(0, [paragraph]);
    list.insert(0, [item]);
    fragment.insert(0, [list]);
    text.insert(0, "Goal:", { bold: {} });
    text.insert(5, " Export reports", { bold: null });
    expect(readSessionNote(fragment)).toEqual({
      goal: "Export reports",
      standing: null,
    });
  });

  it("is nothing without either label", () => {
    expect(
      readSessionNote(body(["## Session summary", "Goals and notes"])),
    ).toBeNull();
  });
});
