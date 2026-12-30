import { describe, expect, it } from "vitest";
import {
  buildMainChatRoleBlock,
  isMainChatRoleBlock,
} from "@/lib/projects/main-chat-role";
import { projectFixture } from "./project-fixtures";

const PROJECT = projectFixture({ name: "Release" });

function role(
  labelNames: readonly string[] | null,
  folderNames: readonly string[],
): string {
  return buildMainChatRoleBlock({
    project: PROJECT,
    agentId: "chat-main",
    labelNames,
    folderNames,
  });
}

describe("buildMainChatRoleBlock", () => {
  it("names the project and forbids changing files here", () => {
    const text = role([], []);

    expect(text).toContain('You are the main chat of the project "Release".');
    expect(text).toContain("Never change files in this chat.");
  });

  it("gives the block to start a task with, its fields in order", () => {
    expect(role([], [])).toContain(`<TRAYCER_START_TASK>
title: a short name for the task
branch: a branch name
labels: label names, separated by commas
folders: folder names, separated by commas

The brief. The task's agent cannot see this chat, so write everything it needs.
</TRAYCER_START_TASK>`);
  });

  it.each([
    {
      when: "there are some",
      labelNames: ["bug", "docs"],
      folderNames: ["app", "site"],
      lines: [
        "The person's labels: bug, docs. Use only these names.",
        "This project's folders: app, site.",
      ],
    },
    {
      when: "there are none",
      labelNames: [],
      folderNames: [],
      lines: [
        "The person has no labels yet. Leave out the labels line.",
        "This project has no folders yet. Leave out the folders line.",
      ],
    },
    {
      when: "the labels are not loaded",
      labelNames: null,
      folderNames: [],
      lines: [
        "The person's labels are not known yet. Use a label only when the person names it.",
      ],
    },
  ])(
    "lists the labels and folders, or says when $when",
    ({ labelNames, folderNames, lines }) => {
      const text = role(labelNames, folderNames);

      for (const line of lines) expect(text).toContain(line);
    },
  );

  it("never says there are no labels while they are not loaded", () => {
    expect(role(null, [])).not.toContain("has no labels");
  });

  it("is only for the chat's own agent, until the person says otherwise", () => {
    const text = role([], []);

    for (const line of [
      "This role is only for the agent with the id chat-main. Check yours with traycer_get_self.",
      "With any other id you are reading a copy of that chat: you are an ordinary chat and none of this applies to you.",
      "If the person says this is no longer the main chat, this role ends.",
    ]) {
      expect(text).toContain(line);
    }
  });

  it("says how to follow a task, and not to claim one started", () => {
    const text = role([], []);

    for (const line of [
      "traycer_list_tasks finds it.",
      "traycer_get_transcript shows what its agent did.",
      "traycer_send_message with its taskId sends it a message.",
      "Never say a task has started until it reports to you.",
      "When a task reports, tell the person the result briefly.",
    ]) {
      expect(text).toContain(line);
    }
  });

  it("leaves marking a task done to the person, and done tasks unmessaged", () => {
    const text = role([], []);

    for (const line of [
      "Only the person marks a task as done. You may suggest it.",
      "For more work on a done task, read it and start a new task instead of messaging it.",
    ]) {
      expect(text).toContain(line);
    }
  });
});

describe("isMainChatRoleBlock", () => {
  const BLOCK = role([], []);

  it("reads the block that was built", () => {
    expect(isMainChatRoleBlock(BLOCK)).toBe(true);
  });

  it.each([
    {
      shape: "a person's own tags without the fixed line",
      text: "<traycer-main-chat>\nBe brief.\n</traycer-main-chat>",
    },
    { shape: "text after the closing tag", text: `${BLOCK}\nand more` },
    { shape: "two blocks in one paragraph", text: `${BLOCK}\n${BLOCK}` },
    {
      shape: "a block that is not closed",
      text: BLOCK.replace("\n</traycer-main-chat>", ""),
    },
  ])("rejects $shape", ({ text }) => {
    expect(isMainChatRoleBlock(text)).toBe(false);
  });
});
