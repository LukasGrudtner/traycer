import { describe, expect, it } from "vitest";
import { mainChatRole } from "@/lib/projects/main-chat-role";
import { projectFixture } from "./project-fixtures";

const PROJECT = projectFixture({ name: "Release" });

function role(
  labelNames: readonly string[],
  folderNames: readonly string[],
): string {
  return mainChatRole({ project: PROJECT, labelNames, folderNames });
}

describe("mainChatRole", () => {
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
  ])(
    "lists the labels and folders, or says when $when",
    ({ labelNames, folderNames, lines }) => {
      const text = role(labelNames, folderNames);

      for (const line of lines) expect(text).toContain(line);
    },
  );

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

  it("carries no tags around it, which the message adds", () => {
    const text = role([], []);

    expect(text.startsWith("<")).toBe(false);
    expect(text.endsWith(">")).toBe(false);
  });
});
