import {
  useCallback,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useShallow } from "zustand/react/shallow";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import type { ResponseOfMethod } from "@traycer-clients/shared/host-transport/host-messenger";
import { useEpicIndexSearchTitles } from "@/hooks/epic/use-epic-index-search-titles-query";
import { MARKDOWN_ARTIFACT_KINDS } from "@/lib/artifacts/node-display";
import { subscribeChatTurnCompletions } from "@/lib/chats/chat-turn-completions";
import type { HostRpcRegistry } from "@/lib/host";
import { getEpicSessionController } from "@/lib/registries/epic-session-controller";
import { isEpicSessionLive } from "@/lib/registries/epic-session-write-throughs";
import type { ArtifactIndexSession } from "@/stores/epics/artifact-index/artifact-index-session";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import type { OpenEpicStoreHandle } from "@/stores/epics/open-epic/store";
import { useLastRequestStore } from "@/stores/task-bots/last-request-store";
import { SESSION_NOTE_TITLE } from "@/stores/task-bots/session-note";
import { recordNoteDocument } from "@/stores/task-bots/session-note-recorder";

/** Room for the other documents whose titles merely contain the note's. */
const NOTE_SEARCH_LIMIT = 20;

type TitleAnswer = ResponseOfMethod<HostRpcRegistry, "epic.index.searchTitles">;

/**
 * The note's id in an answer: `null` when the task has no such document,
 * `undefined` while the answer cannot say. Exact titles start with the query,
 * so they lead the answer, newest first.
 */
function answeredNoteId(
  answer: TitleAnswer | undefined,
): string | null | undefined {
  if (answer === undefined || answer.kind !== "answer") return undefined;
  const title = SESSION_NOTE_TITLE.toLowerCase();
  const hit = answer.hits.find(
    (candidate) => candidate.artifact.title.trim().toLowerCase() === title,
  );
  if (hit !== undefined) return hit.artifact.id;
  return answer.nextCursor === null ? null : undefined;
}

/** Each open task with one of its tabs, which the session is read through. */
function openTaskTabs(state: {
  readonly openTabOrder: ReadonlyArray<string>;
  readonly tabsById: Readonly<
    Record<string, { readonly epicId: string } | undefined>
  >;
}): Readonly<Record<string, string>> {
  const tabIdByEpicId: Record<string, string> = {};
  for (const tabId of state.openTabOrder) {
    const epicId = state.tabsById[tabId]?.epicId;
    if (epicId !== undefined) tabIdByEpicId[epicId] = tabId;
  }
  return tabIdByEpicId;
}

/**
 * Records the note of every open task whose artifacts are read page by page, so
 * its session does not list them. A task whose session does list them records
 * its note with the session's other write-throughs.
 */
export function IndexedSessionNoteBridge(): ReactNode {
  const tabs = useEpicCanvasStore(useShallow(openTaskTabs));
  return Object.entries(tabs).map(([epicId, tabId]) => (
    <OpenTaskNote key={epicId} epicId={epicId} tabId={tabId} />
  ));
}

function OpenTaskNote(props: {
  readonly epicId: string;
  readonly tabId: string;
}): ReactNode {
  const { epicId, tabId } = props;
  const controller = getEpicSessionController();
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  );
  const readSnapshot = useCallback(
    () => controller.readTabSnapshot(epicId, tabId),
    [controller, epicId, tabId],
  );
  const { handle, artifactIndexSession, sessionHostClient } =
    useSyncExternalStore(subscribe, readSnapshot);
  if (
    handle === null ||
    artifactIndexSession === null ||
    sessionHostClient === null
  ) {
    return null;
  }
  return (
    <IndexedSessionNote
      epicId={epicId}
      handle={handle}
      session={artifactIndexSession}
      client={sessionHostClient}
    />
  );
}

/**
 * The note's document is found by its title, and asked for again when a bot of
 * the task finishes a turn.
 */
function IndexedSessionNote(props: {
  readonly epicId: string;
  readonly handle: OpenEpicStoreHandle;
  readonly session: ArtifactIndexSession;
  readonly client: HostClient<HostRpcRegistry>;
}): ReactNode {
  const { epicId, handle } = props;
  const search = useEpicIndexSearchTitles({
    session: props.session,
    client: props.client,
    epicId,
    query: SESSION_NOTE_TITLE,
    kinds: MARKDOWN_ARTIFACT_KINDS,
    limit: NOTE_SEARCH_LIMIT,
    enabled: true,
    keepPreviousAnswer: false,
  });
  const noteId = answeredNoteId(search.data);
  const { refetch } = search;

  useEffect(
    () =>
      subscribeChatTurnCompletions((completion) => {
        if (completion.epicId === epicId) void refetch();
      }),
    [epicId, refetch],
  );

  useEffect(() => {
    if (noteId === undefined) return;
    const canWrite = (): boolean => isEpicSessionLive(handle);
    if (noteId === null) {
      if (canWrite()) {
        useLastRequestStore.getState().setNote(epicId, null, Date.now());
      }
      return;
    }
    // A body is served once its record is, so both are held.
    const releaseRecord = handle.holdArtifactRecord(noteId);
    const releaseBody = recordNoteDocument(
      epicId,
      handle.store,
      noteId,
      canWrite,
    );
    return () => {
      releaseBody();
      releaseRecord();
    };
  }, [epicId, handle, noteId]);

  return null;
}
