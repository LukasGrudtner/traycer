import type { JsonContent } from "@traycer/protocol/common/registry";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { withAddedBlocks } from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";

/** `content` as sent: carrying a project's context block. */
export function carryingProjectContext(content: JsonContent): JsonContent {
  return withAddedBlocks(content, [
    buildProjectContextBlock(projectFixture({ description: "Background" })),
  ]);
}

/** The two shapes every place that takes added blocks off a message reads. */
export const CARRIED_BLOCKS: ReadonlyArray<{
  readonly carrying: string;
  readonly carry: (content: JsonContent) => JsonContent;
}> = [
  {
    carrying: "both added blocks",
    carry: (content) =>
      withAddedBlocks(content, [
        buildProjectContextBlock(projectFixture({ description: "Background" })),
        buildTaskInstructionsBlock(true),
      ]),
  },
  {
    carrying: "the instruction block alone",
    carry: (content) =>
      withAddedBlocks(content, [buildTaskInstructionsBlock(true)]),
  },
];
