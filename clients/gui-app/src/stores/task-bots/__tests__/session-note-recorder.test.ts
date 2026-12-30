import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { ArtifactProjection } from "@/stores/epics/open-epic/types";
import { useLastRequestStore } from "../last-request-store";
import {
  recordSessionNote,
  type NoteSessionState,
} from "../session-note-recorder";

const TASK = "task-1";

function artifact(title: string): ArtifactProjection {
  return {
    id: "note",
    kind: "spec",
    title,
    folderName: "note",
    parentId: null,
    artifactRoomId: "room",
    createdAt: 1,
    updatedAt: 1,
    status: null,
    createdManually: false,
  };
}

function paragraph(text: string): Y.XmlElement {
  const element = new Y.XmlElement("paragraph");
  element.insert(0, [new Y.XmlText(text)]);
  return element;
}

/** A session with one document, whose body arrives when a test says so. */
function session(title: string) {
  const body = new Y.Doc().getXmlFragment("body");
  const release = vi.fn();
  const listeners = new Set<() => void>();
  const acquire = vi.fn(() => release);
  let resident = false;
  let records: NoteSessionState["artifacts"] = {
    byId: { note: artifact(title) },
    allIds: ["note"],
  };
  const notify = (): void => {
    listeners.forEach((listener) => {
      listener();
    });
  };
  return {
    body,
    release,
    acquire,
    getState: (): NoteSessionState => ({
      artifacts: records,
      artifactRecordMode: {
        pair: "state1",
        authorityEpoch: "epoch-1",
        replicaGeneration: 1,
        cycle: 1,
      },
      getArtifactBodyDocKey: () => "room",
      getArtifactFragment: () => (resident ? body : null),
      acquireArtifactBodyLease: acquire,
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    arrive: () => {
      resident = true;
      notify();
    },
    remove: () => {
      records = { byId: {}, allIds: [] };
      notify();
    },
  };
}

function note() {
  const { byTaskId } = useLastRequestStore.getState();
  return Object.hasOwn(byTaskId, TASK) ? byTaskId[TASK].note : null;
}

beforeEach(() => {
  useLastRequestStore.setState({ viewerId: "user-1", byTaskId: {} });
});

afterEach(() => {
  useLastRequestStore.setState({ viewerId: null, byTaskId: {}, byViewer: {} });
});

describe("recording a task's note", () => {
  it("reads it once it arrives, and again when a bot rewrites it", () => {
    const task = session("Session summary");
    task.body.insert(0, [paragraph("Goal: Export reports")]);
    const recording = recordSessionNote(TASK, task, () => true);
    expect(note()).toBeNull();

    task.arrive();
    expect(note()).toEqual({ goal: "Export reports", standing: null });

    task.body.insert(1, [paragraph("Where it stands: Windows is left")]);
    expect(note()?.standing).toBe("Windows is left");
    expect(task.acquire).toHaveBeenCalledOnce();

    recording.detach();
    expect(task.release).toHaveBeenCalledOnce();
  });

  it("forgets it and lets the body go when the document is removed", () => {
    const task = session("session SUMMARY ");
    task.body.insert(0, [paragraph("Goal: Export reports")]);
    recordSessionNote(TASK, task, () => true);
    task.arrive();
    task.remove();
    expect(note()).toBeNull();
    expect(task.release).toHaveBeenCalledOnce();
  });

  it("holds no other document", () => {
    const task = session("Meeting notes");
    recordSessionNote(TASK, task, () => true);
    task.arrive();
    expect(task.acquire).not.toHaveBeenCalled();
  });
});
