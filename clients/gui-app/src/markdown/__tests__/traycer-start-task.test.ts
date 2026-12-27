import { describe, expect, it } from "vitest";
import {
  parseTraycerReplyMarkdown,
  readTraycerReplyStartTasks,
} from "@/markdown/traycer-start-task";

function block(lines: ReadonlyArray<string>): string {
  return ["<TRAYCER_START_TASK>", ...lines, "</TRAYCER_START_TASK>"].join("\n");
}

const DATES = block([
  "title: CSV import fails on dates",
  "branch: fix/csv-dates",
  "labels: bug, import",
  "folders: myfinance",
  "owner: nobody",
  "",
  "Read the dates day first.",
  "",
  "Add a test.",
]);
const YEARS = block(["title: Two-digit years", "", "Read them as 20xx."]);

function starts(markdown: string) {
  return readTraycerReplyStartTasks([{ blockId: "text-1", markdown }]);
}

describe("start blocks", () => {
  it("reads the header and the whole brief", () => {
    expect(starts(DATES)[0].task).toEqual({
      title: "CSV import fails on dates",
      branch: "fix/csv-dates",
      labelNames: ["bug", "import"],
      folderNames: ["myfinance"],
      brief: "Read the dates day first.\n\nAdd a test.",
    });
  });

  it("numbers the blocks across the reply's text blocks", () => {
    const requests = readTraycerReplyStartTasks([
      { blockId: "text-1", markdown: `Two tasks.\n\n${DATES}\n\n${YEARS}` },
      { blockId: "text-2", markdown: YEARS },
    ]);

    expect(
      requests.map((request) => [request.textBlockId, request.blockIndex]),
    ).toEqual([
      ["text-1", 0],
      ["text-1", 1],
      ["text-2", 2],
    ]);
  });

  it.each([
    { case: "inside a code fence", markdown: `\`\`\`\n${DATES}\n\`\`\`` },
    {
      case: "inside a fence that holds another fence's opening line",
      markdown: `\`\`\`\n\`\`\`text\n${DATES}\n\`\`\``,
    },
    {
      case: "inside a fence after a line that starts with inline backticks",
      markdown: `\`\`\`x\`\`\` is inline.\n\n\`\`\`\n${DATES}\n\`\`\``,
    },
    { case: "quoted", markdown: DATES.replace(/^/gm, "> ") },
    { case: "indented as code", markdown: DATES.replace(/^/gm, "    ") },
    { case: "named inside a sentence", markdown: `Write ${DATES}` },
    {
      case: "cut off before its closing tag",
      markdown: DATES.replace("\n</TRAYCER_START_TASK>", ""),
    },
    { case: "without a title", markdown: block(["branch: x", "", "Do it."]) },
    { case: "without a brief", markdown: block(["title: Dates"]) },
    {
      case: "with a brief that runs into the header",
      markdown: block(["title: Dates", "Read them day first."]),
    },
  ])("takes no request from a block $case", ({ markdown }) => {
    expect(starts(markdown)).toEqual([]);
  });

  it("keeps the text around a block, and its ids while the reply streams", () => {
    const markdown = `Before.\n\n${DATES}\n\nAfter.`;
    const early = parseTraycerReplyMarkdown(
      markdown.slice(0, -3),
      true,
      true,
    );
    const whole = parseTraycerReplyMarkdown(markdown, false, true);

    expect(whole.map((part) => part.kind)).toEqual([
      "markdown",
      "start_task",
      "markdown",
    ]);
    expect(early.map((part) => part.id)).toEqual(whole.map((part) => part.id));
    expect(new Set(whole.map((part) => part.id)).size).toBe(3);
  });

  it("shows a block being written by its title, never its tag or header", () => {
    const streamed = (end: string) =>
      parseTraycerReplyMarkdown(
        `Before.\n\n${YEARS.slice(0, YEARS.indexOf(end))}`,
        true,
        true,
      );
    const before = { kind: "markdown", id: "markdown:0" };

    for (const end of ["AYCER_START", "title:", "-digit"]) {
      expect(streamed(end)).toMatchObject([before]);
    }
    expect(streamed("Read them")).toMatchObject([
      before,
      { kind: "start_task_writing", title: "Two-digit years" },
    ]);
    expect(streamed("Read them").at(-1)?.id).toBe(
      parseTraycerReplyMarkdown(`Before.\n\n${YEARS}`, false, true).at(-1)?.id,
    );
  });

  it("is plain text again when the reply ends with the block unclosed", () => {
    const cut = YEARS.replace("\n</TRAYCER_START_TASK>", "");

    expect(parseTraycerReplyMarkdown(cut, false, true)).toEqual([
      { kind: "markdown", id: "markdown:0", markdown: cut },
    ]);
  });

  it("is ordinary text outside a main chat", () => {
    expect(parseTraycerReplyMarkdown(DATES, false, false)).toEqual([
      { kind: "markdown", id: "markdown:0", markdown: DATES },
    ]);
  });
});
