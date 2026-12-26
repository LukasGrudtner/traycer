import type { JsonContent } from "@traycer/protocol/common/registry";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  buildProjectContextBlock,
  withProjectContext,
} from "@/lib/projects/project-context-block";

/** `content` as sent: carrying a project's context block. */
export function carryingProjectContext(content: JsonContent): JsonContent {
  return withProjectContext(
    content,
    buildProjectContextBlock(projectFixture({ description: "Background" })),
  );
}
