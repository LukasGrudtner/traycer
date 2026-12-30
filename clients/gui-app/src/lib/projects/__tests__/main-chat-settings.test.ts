import { describe, expect, it } from "vitest";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import { buildChatRunSettings } from "@/lib/composer/chat-run-settings";
import { mainChatSeedSettings } from "@/lib/projects/main-chat-settings";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";

const BASE: ChatRunSettings = buildChatRunSettings({
  selection: {
    harnessId: "claude",
    modelSlug: "opus",
    profileId: "work",
  },
  permission: "supervised",
  reasoning: "high",
  serviceTier: "fast",
  ultracode: false,
});

const NO_CHOICE: ProjectTaskDefaults = {
  harnessId: null,
  model: null,
  reasoningEffort: null,
  permissionMode: null,
  worktreeByFolderKey: {},
};

describe("mainChatSeedSettings", () => {
  it("is the base without project defaults", () => {
    expect(mainChatSeedSettings(null, BASE)).toBe(BASE);
  });

  it.each<{
    readonly name: string;
    readonly defaults: ProjectTaskDefaults;
    readonly expected: Partial<ChatRunSettings>;
  }>([
    {
      name: "keeps the base's own choices for defaults that leave them open",
      defaults: NO_CHOICE,
      expected: BASE,
    },
    {
      name: "carries no model, effort, tier or account to another agent",
      defaults: { ...NO_CHOICE, harnessId: "codex" },
      expected: {
        harnessId: "codex",
        model: "",
        reasoningEffort: null,
        serviceTier: null,
        profileId: null,
      },
    },
    {
      name: "carries the account but no effort or tier to another model",
      defaults: { ...NO_CHOICE, model: "sonnet" },
      expected: {
        model: "sonnet",
        reasoningEffort: null,
        serviceTier: null,
        profileId: "work",
      },
    },
    {
      name: "takes the project's effort and permission mode",
      defaults: {
        ...NO_CHOICE,
        reasoningEffort: "low",
        permissionMode: "full_access",
      },
      expected: {
        model: "opus",
        reasoningEffort: "low",
        permissionMode: "full_access",
      },
    },
  ])("$name", ({ defaults, expected }) => {
    expect(mainChatSeedSettings(defaults, BASE)).toEqual({
      ...BASE,
      ...expected,
    });
  });
});
