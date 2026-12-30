import { describe, expect, it } from "vitest";
import {
  buildTaskInstructionsBlock,
  isTaskInstructionsBlock,
} from "@/lib/composer/task-instructions-block";

describe("buildTaskInstructionsBlock", () => {
  it("asks for the next step that marks the task, in the form the chat reads", () => {
    const block = buildTaskInstructionsBlock(true);
    if (block === null) throw new Error("expected a block");

    expect(isTaskInstructionsBlock(block)).toBe(true);
    expect(block).toContain(
      "<TRAYCER_NEXT_STEPS>\n- [] Mark this task as done\n</TRAYCER_NEXT_STEPS>",
    );
  });

  it("is nothing with the setting off", () => {
    expect(buildTaskInstructionsBlock(false)).toBeNull();
  });
});
