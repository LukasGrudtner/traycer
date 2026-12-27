import type * as Y from "yjs";
import { isMarkdownArtifactKind } from "@/lib/artifacts/node-display";
import { projectionHasArtifactRecords } from "@/lib/registries/artifact-index-seam";
import type { OpenEpicState } from "@/stores/epics/open-epic/store";
import type { ArtifactsSlice } from "@/stores/epics/open-epic/types";
import { useLastRequestStore } from "@/stores/task-bots/last-request-store";
import { readSessionNote, SESSION_NOTE_TITLE } from "./session-note";

/** The parts of a task's session the note is read from. */
export type NoteSessionState = Pick<
  OpenEpicState,
  | "artifacts"
  | "artifactRecordMode"
  | "getArtifactBodyDocKey"
  | "getArtifactFragment"
  | "acquireArtifactBodyLease"
>;

export interface NoteSession {
  readonly getState: () => NoteSessionState;
  readonly subscribe: (listener: () => void) => () => void;
}

/** The document that is the task's note: the newest of that name. */
function noteArtifactId(artifacts: ArtifactsSlice): string | null {
  const named = Object.values(artifacts.byId).filter(
    (artifact) =>
      isMarkdownArtifactKind(artifact.kind) &&
      artifact.title.trim().toLowerCase() === SESSION_NOTE_TITLE.toLowerCase(),
  );
  named.sort((left, right) => right.updatedAt - left.updatedAt);
  return named.at(0)?.id ?? null;
}

/**
 * Keeps this device's copy of the task's note in step with the document, for as
 * long as the session lives. The document's body is held open while it exists:
 * nothing else says that a bot rewrote it. A body that has not arrived leaves
 * the copy as it was.
 */
export function recordSessionNote(
  epicId: string,
  session: NoteSession,
  canWrite: () => boolean,
): { readonly flush: () => void; readonly detach: () => void } {
  let artifacts: ArtifactsSlice | null = null;
  let artifactId: string | null = null;
  let held: { readonly key: string; release: () => void } | null = null;
  let fragment: Y.XmlFragment | null = null;

  const read = (): void => {
    if (!canWrite() || fragment === null || fragment.length === 0) return;
    useLastRequestStore
      .getState()
      .setNote(epicId, readSessionNote(fragment), Date.now());
  };
  const observe = (next: Y.XmlFragment | null): void => {
    if (next === fragment) return;
    fragment?.unobserveDeep(read);
    fragment = next;
    fragment?.observeDeep(read);
    read();
  };
  const drop = (): void => {
    observe(null);
    held?.release();
    held = null;
  };
  const sync = (): void => {
    if (!canWrite()) return;
    const state = session.getState();
    if (!projectionHasArtifactRecords(state)) return;
    if (state.artifacts !== artifacts) {
      artifacts = state.artifacts;
      artifactId = noteArtifactId(artifacts);
    }
    if (artifactId === null) {
      drop();
      useLastRequestStore.getState().setNote(epicId, null, Date.now());
      return;
    }
    const docKey = state.getArtifactBodyDocKey(artifactId);
    if (docKey === null) return;
    const key = `${artifactId} ${docKey}`;
    if (held?.key !== key) {
      drop();
      // Set before the lease is taken: taking it can notify this subscriber.
      const next = { key, release: (): void => undefined };
      held = next;
      next.release = state.acquireArtifactBodyLease(artifactId);
    }
    observe(session.getState().getArtifactFragment(artifactId));
  };

  sync();
  const unsubscribe = session.subscribe(sync);
  return {
    flush: sync,
    detach: () => {
      unsubscribe();
      drop();
    },
  };
}
