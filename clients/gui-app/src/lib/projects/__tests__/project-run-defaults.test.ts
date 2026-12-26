import { describe, expect, it } from "vitest";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type { ModelOption } from "@/components/home/data/landing-options";
import type { AppliedProjectDefaults } from "@/lib/projects/landing-project-binding";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";
import {
  agentMemoryWrites,
  blankAppliedDefaults,
  lastUsedRunSettings,
  projectDraftWrite,
  projectModelAvailability,
  projectModelPick,
  withoutProjectValues,
  type ProjectModelCatalog,
} from "@/lib/projects/project-run-defaults";
import { harnessRow } from "@/lib/sandboxes/__tests__/pending-send-fixtures";

const DEFAULTS: ProjectTaskDefaults = {
  harnessId: "codex",
  model: "gpt-project",
  reasoningEffort: "high",
  permissionMode: "full_access",
  worktreeByFolderKey: {},
};

const CURRENT: ChatRunSettings = {
  ultracode: false,
  harnessId: "claude",
  model: "sonnet",
  permissionMode: "supervised",
  reasoningEffort: "low",
  serviceTier: null,
  agentMode: "regular",
  profileId: null,
};

/** A draft holding everything the project's defaults name. */
const PROJECT_RUN: ChatRunSettings = {
  ...CURRENT,
  harnessId: "codex",
  model: "gpt-project",
  reasoningEffort: "high",
  permissionMode: "full_access",
};

const APPLIED: AppliedProjectDefaults = {
  hostId: "host-a",
  harnessId: "codex",
  model: "gpt-project",
  reasoningEffort: "high",
  permissionMode: "full_access",
  picked: { model: false, reasoningEffort: false, permissionMode: false },
  replaced: CURRENT,
};

function model(slug: string): ModelOption {
  return {
    harnessId: "codex",
    slug,
    label: slug,
    description: null,
    contextWindow: null,
    maxOutputTokens: null,
    defaultReasoningEffort: null,
    supportedReasoningEfforts: ["low", "medium", "high"].map((id) => ({
      id,
      label: id,
      description: null,
    })),
    defaultServiceTier: null,
    supportedServiceTiers: [],
    metadata: {},
  };
}

const PROJECT_MODEL = model("gpt-project");
const KEPT_MODEL = model("gpt-kept");
const FIRST_MODEL = model("gpt-first");
const HARNESSES = [harnessRow("claude", {}), harnessRow("codex", {})];

const CATALOG: ProjectModelCatalog = {
  failed: false,
  harnesses: HARNESSES,
  models: [FIRST_MODEL, KEPT_MODEL, PROJECT_MODEL],
  profileId: null,
};

describe("projectModelAvailability", () => {
  it.each([
    {
      when: "the defaults hold only folder choices",
      defaults: { ...DEFAULTS, harnessId: null, permissionMode: null },
      catalog: { ...CATALOG, harnesses: undefined },
      kind: "unnamed",
    },
    {
      when: "a permission mode waits for the agents' list",
      defaults: { ...DEFAULTS, harnessId: null },
      catalog: { ...CATALOG, harnesses: undefined },
      kind: "reading",
    },
    {
      when: "the defaults name no agent",
      defaults: { ...DEFAULTS, harnessId: null },
      catalog: CATALOG,
      kind: "unnamed",
    },
    {
      when: "a read failed",
      defaults: DEFAULTS,
      catalog: { ...CATALOG, failed: true },
      kind: "failed",
    },
    {
      when: "the agent's models are not read yet",
      defaults: DEFAULTS,
      catalog: { ...CATALOG, models: undefined },
      kind: "reading",
    },
    {
      when: "the agent is not available",
      defaults: DEFAULTS,
      catalog: {
        ...CATALOG,
        harnesses: [harnessRow("codex", { available: false })],
      },
      kind: "unavailable",
    },
    {
      when: "the named model is not listed",
      defaults: { ...DEFAULTS, model: "gpt-gone" },
      catalog: CATALOG,
      kind: "unavailable",
    },
  ])("is $kind when $when", ({ defaults, catalog, kind }) => {
    expect(
      projectModelAvailability({ defaults, catalog, rememberedModel: "" }),
    ).toEqual({ kind });
  });

  it.each([
    {
      from: "the project",
      named: "gpt-project",
      rememberedModel: "gpt-kept",
      expected: PROJECT_MODEL,
    },
    {
      from: "the remembered one",
      named: null,
      rememberedModel: "gpt-kept",
      expected: KEPT_MODEL,
    },
    {
      from: "the first listed",
      named: null,
      rememberedModel: "",
      expected: FIRST_MODEL,
    },
  ])("takes the model from $from", ({ named, rememberedModel, expected }) => {
    expect(
      projectModelAvailability({
        defaults: { ...DEFAULTS, model: named },
        catalog: CATALOG,
        rememberedModel,
      }),
    ).toEqual({ kind: "available", harnessId: "codex", model: expected });
  });
});

describe("projectModelPick", () => {
  const shown: ChatRunSettings = {
    ...PROJECT_RUN,
    reasoningEffort: "medium",
    serviceTier: "shown-tier",
  };
  const remembered = { reasoningEffort: "low", serviceTier: "kept-tier" };

  it.each([
    {
      case: "the project's effort over the composer's",
      effort: "high",
      current: shown,
      expected: { reasoningEffort: "high", serviceTier: "shown-tier" },
    },
    {
      case: "what the composer shows for that model",
      effort: null,
      current: shown,
      expected: { reasoningEffort: "medium", serviceTier: "shown-tier" },
    },
    {
      case: "what is remembered when the composer shows another model",
      effort: null,
      current: CURRENT,
      expected: remembered,
    },
  ])("takes $case", ({ effort, current, expected }) => {
    expect(
      projectModelPick({
        defaults: { ...DEFAULTS, reasoningEffort: effort },
        harnessId: "codex",
        model: PROJECT_MODEL,
        current,
        remembered,
        profileId: "work",
      }),
    ).toEqual({
      harnessId: "codex",
      model: "gpt-project",
      profileId: "work",
      ...expected,
    });
  });
});

describe("blankAppliedDefaults", () => {
  it("keeps the first record's picks and the settings it replaced", () => {
    const first = {
      ...APPLIED,
      picked: { ...APPLIED.picked, permissionMode: true },
    };

    expect(blankAppliedDefaults("host-b", first, PROJECT_RUN)).toEqual({
      hostId: "host-b",
      harnessId: null,
      model: null,
      reasoningEffort: null,
      permissionMode: null,
      picked: first.picked,
      replaced: CURRENT,
    });
  });
});

describe("projectDraftWrite", () => {
  const record = blankAppliedDefaults("host-a", null, CURRENT);

  it("records each field it wrote", () => {
    expect(
      projectDraftWrite({
        current: CURRENT,
        defaults: DEFAULTS,
        pick: {
          harnessId: "codex",
          model: "gpt-project",
          reasoningEffort: "high",
          serviceTier: null,
          profileId: null,
        },
        record,
        harnesses: HARNESSES,
        hostKnowsAutoMode: false,
      }),
    ).toEqual({ settings: PROJECT_RUN, applied: APPLIED });
  });

  it("writes over nothing the person picked", () => {
    const picked = {
      ...record,
      picked: { model: true, reasoningEffort: true, permissionMode: true },
    };

    expect(
      projectDraftWrite({
        current: CURRENT,
        defaults: DEFAULTS,
        pick: {
          harnessId: "codex",
          model: "gpt-project",
          reasoningEffort: "high",
          serviceTier: null,
          profileId: null,
        },
        record: picked,
        harnesses: HARNESSES,
        hostKnowsAutoMode: false,
      }),
    ).toEqual({ settings: null, applied: picked });
  });

  it("waits while the composer has no model to store a permission mode with", () => {
    expect(
      projectDraftWrite({
        current: { ...CURRENT, model: "" },
        defaults: DEFAULTS,
        pick: null,
        record,
        harnesses: HARNESSES,
        hostKnowsAutoMode: false,
      }),
    ).toBeNull();
  });
});

describe("withoutProjectValues", () => {
  const other: ChatRunSettings = {
    ...CURRENT,
    permissionMode: "auto",
    profileId: "other-account",
  };

  it("takes every untouched field, the account going with the agent", () => {
    expect(withoutProjectValues(PROJECT_RUN, APPLIED, other)).toEqual(other);
  });

  it("leaves a field changed since", () => {
    expect(
      withoutProjectValues(
        { ...PROJECT_RUN, reasoningEffort: "medium" },
        APPLIED,
        other,
      ),
    ).toEqual({ ...other, reasoningEffort: "medium" });
  });
});

describe("lastUsedRunSettings", () => {
  it("keeps the earlier value of each field the project wrote", () => {
    const next: ChatRunSettings = { ...PROJECT_RUN, model: "gpt-kept" };

    expect(lastUsedRunSettings(next, CURRENT, APPLIED)).toEqual({
      ...next,
      reasoningEffort: "low",
      permissionMode: "supervised",
    });
  });

  it("remembers nothing when there is no earlier value to keep", () => {
    expect(lastUsedRunSettings(PROJECT_RUN, null, APPLIED)).toBeNull();
  });

  it("remembers a run that uses nothing of the project's, with no earlier value", () => {
    expect(lastUsedRunSettings(CURRENT, null, APPLIED)).toEqual(CURRENT);
  });
});

describe("agentMemoryWrites", () => {
  const remembered = { reasoningEffort: "low", serviceTier: null };
  const last = {
    modelSlug: "gpt-older",
    reasoningEffort: "high",
    serviceTier: null,
  };

  it("records nothing for the project's model with nothing of the person's on it", () => {
    expect(
      agentMemoryWrites({
        settings: PROJECT_RUN,
        applied: APPLIED,
        remembered,
        last,
      }),
    ).toEqual([]);
  });

  it("records the person's effort on the project's model and then their last model again", () => {
    const settings = { ...PROJECT_RUN, reasoningEffort: "medium" };

    expect(
      agentMemoryWrites({ settings, applied: APPLIED, remembered, last }),
    ).toEqual([
      settings,
      { ...settings, model: "gpt-older", reasoningEffort: "high" },
    ]);
  });

  it("keeps the remembered effort for a model the person picked while the project's effort is on it", () => {
    const settings = { ...PROJECT_RUN, model: "gpt-kept" };

    expect(
      agentMemoryWrites({ settings, applied: APPLIED, remembered, last }),
    ).toEqual([{ ...settings, reasoningEffort: "low" }]);
  });
});
