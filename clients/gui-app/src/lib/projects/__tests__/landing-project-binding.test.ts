import { describe, expect, it } from "vitest";
import {
  landingProjectBindingToDesktopValue,
  parseLandingProjectBinding,
  type LandingProjectBinding,
} from "@/lib/projects/landing-project-binding";

const BINDING: LandingProjectBinding = {
  projectId: "project-a",
  includeContext: false,
  applied: {
    hostId: "host-a",
    harnessId: "codex",
    model: "gpt-project",
    reasoningEffort: "high",
    permissionMode: "full_access",
    picked: { model: false, reasoningEffort: true, permissionMode: false },
    replaced: null,
  },
};

describe("parseLandingProjectBinding", () => {
  it("reads back what was written for the desktop projection", () => {
    expect(
      parseLandingProjectBinding(landingProjectBindingToDesktopValue(BINDING)),
    ).toEqual(BINDING);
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
      applied: null,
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
