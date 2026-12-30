import { withoutAddedBlocks } from "@/lib/composer/added-blocks";
import { isJsonContent } from "@/lib/editor/prosemirror-json";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { jsonValuesEqual } from "@/lib/json-values-equal";
import { stripBase64ImageNodes } from "@/lib/composer/strip-base64-image-nodes";
import {
  replaySubmittedChatJSONContent,
  type SubmittedCommandWitness,
} from "@/lib/composer/tiptap-json-content";

/** Compare the saved desktop projection with the exact submitted transform. */
export function pendingLandingSourceContent(
  source: unknown,
  submitted: unknown,
  command: SubmittedCommandWitness | null,
): JsonContent | null {
  try {
    if (
      !isJsonContent(source, 0) ||
      source.type !== "doc" ||
      stripBase64ImageNodes(source) !== source
    )
      return null;
    for (const node of source.content ?? []) {
      if (node.type !== "attachmentGroup") break;
      if (
        Object.keys(node).some((key) => key !== "type" && key !== "content") ||
        (node.content ?? []).some((child) => child.type !== "imageAttachment")
      )
        return null;
    }
    if (!isJsonContent(submitted, 0)) return null;
    const replay = replaySubmittedChatJSONContent(source, command);
    // A new task's message also carries what Traycer adds, which the draft
    // never held. It goes with the message all the same.
    return replay.consumed &&
      jsonValuesEqual(replay.content, withoutAddedBlocks(submitted))
      ? submitted
      : null;
  } catch {
    return null;
  }
}
