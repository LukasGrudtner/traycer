export type ChatCollapsibleKind =
  | "subagent"
  | "activity-group"
  | "a2a-send"
  | "a2a-received"
  | "start-brief"
  | "interview";

export interface ChatCollapsibleKey {
  readonly tileInstanceId: string;
  readonly kind: ChatCollapsibleKind;
  readonly id: string;
}

export function createChatCollapsibleKey(
  tileInstanceId: string,
  kind: ChatCollapsibleKind,
  id: string,
): ChatCollapsibleKey {
  return { tileInstanceId, kind, id };
}

export function serializeChatCollapsibleKey(key: ChatCollapsibleKey): string {
  return JSON.stringify([key.tileInstanceId, key.kind, key.id]);
}

export function derivePromotedSubagentRenderId(segmentId: string): string {
  return `promoted:${segmentId}`;
}

export function deriveActivityGroupRenderId(
  firstChildSegmentId: string,
): string {
  return `activity:${firstChildSegmentId}`;
}

export function deriveSubagentCollapsibleKey(
  tileInstanceId: string,
  renderId: string,
): ChatCollapsibleKey {
  return createChatCollapsibleKey(tileInstanceId, "subagent", renderId);
}

export function deriveActivityGroupCollapsibleKey(
  tileInstanceId: string,
  groupId: string,
): ChatCollapsibleKey {
  return createChatCollapsibleKey(tileInstanceId, "activity-group", groupId);
}

export function deriveA2ASendCollapsibleKey(
  tileInstanceId: string,
  segmentId: string,
): ChatCollapsibleKey {
  return createChatCollapsibleKey(tileInstanceId, "a2a-send", segmentId);
}

export function deriveA2AReceivedCollapsibleKey(
  tileInstanceId: string,
  messageId: string,
): ChatCollapsibleKey {
  return createChatCollapsibleKey(tileInstanceId, "a2a-received", messageId);
}

/** The folded brief of the start block at `partId` of a text segment. */
export function deriveStartBriefCollapsibleKey(
  tileInstanceId: string,
  segmentId: string,
  partId: string,
): ChatCollapsibleKey {
  return createChatCollapsibleKey(
    tileInstanceId,
    "start-brief",
    `${segmentId}:${partId}`,
  );
}

export function deriveInterviewCollapsibleKey(
  tileInstanceId: string,
  blockId: string,
): ChatCollapsibleKey {
  return createChatCollapsibleKey(tileInstanceId, "interview", blockId);
}
