import { describe, expect, it } from "vitest";
import { parseLandingProjectBinding } from "@/lib/projects/landing-project-binding";

describe("parseLandingProjectBinding", () => {
  it("reads a malformed applied record as nothing applied, keeping the binding", () => {
    expect(
      parseLandingProjectBinding({
        projectId: "project-a",
        context: null,
        applied: { hostId: 7 },
      }),
    ).toEqual({ projectId: "project-a", context: null });
  });
});
