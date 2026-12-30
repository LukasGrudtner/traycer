import { describe, expect, it } from "vitest";
import {
  bindingWithoutProject,
  landingProjectBindingToDesktopValue,
  NOTHING_PICKED,
  parseLandingProjectBinding,
  type LandingProjectBinding,
} from "@/lib/projects/landing-project-binding";

const BINDING: LandingProjectBinding = {
  projectId: "project-a",
  includeContext: false,
  context: { projectId: "project-a", hash: "context-hash" },
  applied: {
    hostId: "host-a",
    harnessId: "codex",
    model: "gpt-project",
    reasoningEffort: "high",
    permissionMode: "full_access",
    replaced: null,
  },
  picked: {
    model: false,
    reasoningEffort: true,
    permissionMode: false,
    folders: ["host-a:/work/app"],
    folderList: true,
  },
};

describe("parseLandingProjectBinding", () => {
  it("reads back what was written for the desktop projection", () => {
    expect(
      parseLandingProjectBinding(landingProjectBindingToDesktopValue(BINDING)),
    ).toEqual(BINDING);
  });

  it("reads back a draft in no project, which keeps only its picks", () => {
    const binding = bindingWithoutProject(BINDING.picked, null);
    if (binding === null) throw new Error("expected picks to be kept");

    expect(
      parseLandingProjectBinding(landingProjectBindingToDesktopValue(binding)),
    ).toEqual(binding);
  });

  it("reads a binding the 1.5 app saved, which has no context file", () => {
    const saved = {
      projectId: "project-a",
      includeContext: false,
      applied: {
        hostId: "host-a",
        harnessId: "codex",
        model: "gpt-project",
        reasoningEffort: null,
        permissionMode: "supervised",
        replaced: {
          harnessId: "claude",
          model: "opus",
          permissionMode: "full_access",
          reasoningEffort: null,
          agentMode: "regular",
          serviceTier: null,
          profileId: null,
          ultracode: false,
        },
      },
      picked: {
        model: false,
        reasoningEffort: true,
        permissionMode: false,
        folders: ["host-a:/work/app"],
      },
    };

    expect(parseLandingProjectBinding(saved)).toEqual({
      ...saved,
      context: null,
      picked: { ...saved.picked, folderList: false },
    });
  });

  it("keeps no binding for a draft in no project with nothing picked", () => {
    expect(bindingWithoutProject(NOTHING_PICKED, null)).toBeNull();
  });

  it.each([
    { stored: "no picks", picked: undefined },
    { stored: "malformed picks", picked: { model: "yes" } },
  ])("reads $stored as nothing picked", ({ picked }) => {
    expect(
      parseLandingProjectBinding({
        projectId: "project-a",
        includeContext: true,
        applied: null,
        picked,
      })?.picked,
    ).toEqual(NOTHING_PICKED);
  });

  it("reads picks saved without the folder list as leaving it unchanged", () => {
    const stored = {
      model: true,
      reasoningEffort: false,
      permissionMode: false,
      folders: ["host-a:/work/app"],
    };

    expect(
      parseLandingProjectBinding({
        projectId: "project-a",
        includeContext: true,
        applied: null,
        picked: stored,
      })?.picked,
    ).toEqual({ ...stored, folderList: false });
  });

  it("reads a malformed applied record as nothing applied, keeping the binding", () => {
    expect(
      parseLandingProjectBinding({
        projectId: "project-a",
        includeContext: true,
        applied: { hostId: 7 },
      }),
    ).toEqual({
      projectId: "project-a",
      includeContext: true,
      context: null,
      applied: null,
      picked: NOTHING_PICKED,
    });
  });

  it.each([
    { stored: "nothing", value: undefined },
    { stored: "no project id", value: { includeContext: true, applied: null } },
    {
      stored: "an empty project id",
      value: { projectId: "", includeContext: true, applied: null },
    },
  ])("reads $stored as no project", ({ value }) => {
    expect(parseLandingProjectBinding(value)).toBeNull();
  });
});
