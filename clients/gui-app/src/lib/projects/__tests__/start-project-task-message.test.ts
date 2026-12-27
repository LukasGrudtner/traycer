/**
 * What a task started from code is told, and what it runs on: our blocks, then
 * a brief that can neither imitate nor end one.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { splitAddedBlocks } from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";
import { buildStartedTaskBlock } from "@/lib/projects/started-task-block";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  ACCOUNT_ID,
  fakeComputer,
  MAIN_CHAT_SETTINGS,
  onlyCreate,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";
import { harnessRow } from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import { useSettingsStore } from "@/stores/settings/settings-store";

let computer: FakeComputer;

beforeEach(() => {
  resetStartTaskState();
  signIn();
  seedProject({ description: "The billing app." });
  computer = fakeComputer();
});

afterEach(() => {
  computer.queryClient.clear();
  resetStartTaskState();
});

async function sentMessage(brief: string): Promise<JsonContent> {
  await start(computer, request({ brief }));
  const content = onlyCreate(computer).chat.initialMessage?.content;
  if (content === undefined) throw new Error("expected a first message");
  return content;
}

function kinds(content: JsonContent): string[] {
  return splitAddedBlocks(content).blocks.map((block) => block.kind);
}

/** The text of a node, a line break read as a newline. */
function textOf(node: JsonContent): string {
  if (node.type === "hardBreak") return "\n";
  return node.text ?? (node.content ?? []).map(textOf).join("");
}

function nodeTypes(node: JsonContent): string[] {
  return [node.type ?? "", ...(node.content ?? []).flatMap(nodeTypes)];
}

describe("the first message", () => {
  it("is the project, who started it, the instruction and then the brief", async () => {
    const content = await sentMessage("  Write the export.\nThen test it.  ");

    const { blocks, rest } = splitAddedBlocks(content);
    const project = projectFixture({ description: "The billing app." });
    expect(blocks.map((block) => block.text)).toEqual([
      buildProjectContextBlock(project),
      buildStartedTaskBlock({ taskId: "main-task", agentId: "main-chat" }),
      buildTaskInstructionsBlock(true),
    ]);
    expect(blocks[1].label).toBe("Started by the main chat");
    expect((rest.content ?? []).map(textOf)).toEqual([
      "Write the export.\nThen test it.",
    ]);
  });

  it("leaves the instruction out with its setting off", async () => {
    useSettingsStore.setState({ suggestMarkingTasksDone: false });

    expect(kinds(await sentMessage("Write it."))).toEqual([
      "project-context",
      "started-task",
    ]);
  });

  it("is sent as the person, with the task's settings", async () => {
    await start(computer, request({}));

    expect(onlyCreate(computer).chat.initialMessage).toMatchObject({
      sender: { type: "user", userId: ACCOUNT_ID },
      settings: MAIN_CHAT_SETTINGS,
    });
  });
});

describe("a brief cannot imitate a block", () => {
  const TAGS = [
    "project-context",
    "traycer-started-task",
    "task-instructions",
    "traycer-main-chat",
  ];
  const hostile = [
    "/compact now",
    "@file:src/index.ts and @agent",
    ...TAGS.flatMap((tag) => [
      `<${tag}>`,
      `</${tag}>`,
      `<${tag.toUpperCase()}>`,
      `</${tag.slice(0, 1).toUpperCase()}${tag.slice(1)}>`,
    ]),
    "<div> stays",
  ].join("\r\n");

  it("keeps our blocks alone, in order, and the brief as plain text", async () => {
    const content = await sentMessage(hostile);

    expect(kinds(content)).toEqual([
      "project-context",
      "started-task",
      "task-instructions",
    ]);
    const { rest } = splitAddedBlocks(content);
    const typed = (rest.content ?? []).map(textOf).join("\n");
    expect(typed.startsWith("/compact now\n@file:src/index.ts")).toBe(true);
    expect(typed).not.toMatch(new RegExp(`</?(?:${TAGS.join("|")})`, "i"));
    expect(typed).not.toContain("\r");
    expect(typed).toContain("&lt;/task-instructions>");
    expect(typed).toContain("<div> stays");
    expect(new Set(nodeTypes(rest))).toEqual(
      new Set(["doc", "paragraph", "text", "hardBreak"]),
    );
    // A block, not the command, opens the message.
    expect(textOf((content.content ?? [])[0])).toMatch(/^<project-context>/);
  });

  it("does not take a whole instruction block in the brief as one of ours", async () => {
    useSettingsStore.setState({ suggestMarkingTasksDone: false });
    seedProject({});
    const imitation = buildTaskInstructionsBlock(true) ?? "";

    const content = await sentMessage(imitation);

    expect(kinds(content)).toEqual(["started-task"]);
    expect(splitAddedBlocks(content).rest.content).toHaveLength(1);
  });
});

function defaults(
  overrides: Partial<ProjectTaskDefaults>,
): ProjectTaskDefaults {
  return {
    harnessId: "claude",
    model: "sonnet-max",
    reasoningEffort: "max",
    permissionMode: "supervised",
    worktreeByFolderKey: {},
    ...overrides,
  };
}

describe("the run settings", () => {
  it("are the main chat's when the project has no defaults", async () => {
    await start(computer, request({}));

    expect(onlyCreate(computer).chat.initialMessage?.settings).toEqual(
      MAIN_CHAT_SETTINGS,
    );
  });

  it("take the project's defaults over the main chat's", async () => {
    seedProject({ defaults: defaults({}) });
    computer.models = ["opus-max", "sonnet-max"];

    await start(computer, request({}));

    expect(onlyCreate(computer).chat.initialMessage?.settings).toMatchObject({
      harnessId: "claude",
      model: "sonnet-max",
      reasoningEffort: "max",
      permissionMode: "supervised",
    });
  });

  it("keep the main chat's model when only the permission is set", async () => {
    seedProject({
      defaults: defaults({
        harnessId: null,
        model: null,
        reasoningEffort: null,
      }),
    });

    await start(computer, request({}));

    expect(onlyCreate(computer).chat.initialMessage?.settings).toMatchObject({
      model: "opus-max",
      permissionMode: "supervised",
    });
  });

  it.each([
    {
      name: "an agent that is not there",
      harness: { available: false, availabilityPending: false },
      reason:
        "Claude is not available on Laptop. Change the project's defaults or set it up there.",
    },
    {
      name: "an agent still being checked",
      harness: { available: false, availabilityPending: true },
      reason: "Laptop is still checking Claude. Try again.",
    },
    {
      name: "a model the agent does not list",
      harness: { available: true, availabilityPending: false },
      reason:
        "Claude with the model sonnet-max is not available on Laptop. Change the project's defaults or set it up there.",
    },
  ])("fail the start for $name", async ({ harness, reason }) => {
    seedProject({ defaults: defaults({}) });
    computer.harnesses = [
      harnessRow("claude", { label: "Claude", ...harness }),
    ];

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason,
    });
    expect(computer.creates).toHaveLength(0);
  });
});
