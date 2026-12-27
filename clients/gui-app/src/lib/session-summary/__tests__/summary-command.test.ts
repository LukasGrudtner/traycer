import { describe, expect, it } from "vitest";
import {
  parseSummary,
  summaryCommand,
  SUMMARY_INSTRUCTIONS,
} from "../summary-command";

function promptIn(command: string): string {
  const encoded =
    /^printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| claude /u.exec(
      command,
    )?.[1];
  if (encoded === undefined) throw new Error("Expected an encoded prompt");
  return new TextDecoder().decode(
    Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)),
  );
}

function commandFor(transcript: string): string {
  return summaryCommand({
    transcript,
    currentGoal: "Ship CSV export.",
    startedWith: "Add CSV export",
    lastRequest: "Keep the old button",
  });
}

describe("summaryCommand", () => {
  it("carries the conversation without exposing any of it to the shell", () => {
    const hostile = "it's '; rm -rf ~; echo \"$HOME\" `id`\nação 🎉";
    const command = commandFor(hostile);
    expect(command).not.toContain("rm -rf");
    const prompt = promptIn(command);
    expect(prompt).toContain(hostile);
    expect(prompt).toContain("<current_goal>Ship CSV export.</current_goal>");
    expect(prompt).toContain("<first_request>Add CSV export</first_request>");
    expect(prompt).toContain(
      "<latest_request>Keep the old button</latest_request>",
    );
    expect(SUMMARY_INSTRUCTIONS).not.toContain("'");
  });

  it("keeps a long conversation's opening and end within one command's limit", () => {
    const command = commandFor(`OPENING${"日本🎉".repeat(60_000)}END`);
    expect(command.length).toBeLessThan(128 * 1024);
    const prompt = promptIn(command);
    expect(prompt).toContain("<conversation>\nOPENING日本");
    expect(prompt).toContain("END\n</conversation>");
    expect(prompt).not.toContain("\uFFFD");
  });
});

describe("parseSummary", () => {
  it.each([
    ["plain", '{"goal":" Ship it. ","request":"Fix it."}'],
    ["fenced", '```json\n{"goal":"Ship it.","request":"Fix it."}\n```'],
  ])("reads a %s answer", (_kind, output) => {
    expect(parseSummary(output)).toEqual({
      goal: "Ship it.",
      request: "Fix it.",
    });
  });

  it.each([
    "Not logged in · Please run /login",
    '{"goal":"Ship it."}',
    '{"goal":"","request":"Fix it."}',
    "{broken}",
  ])("reads no summary in %s", (output) => {
    expect(parseSummary(output)).toBeNull();
  });
});
