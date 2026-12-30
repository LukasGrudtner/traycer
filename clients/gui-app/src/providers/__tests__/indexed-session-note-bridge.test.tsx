/**
 * The note of a task read through the index lane: its session lists no
 * documents, so the note is found by title, held, and asked for again when a
 * bot of the task finishes a turn.
 */
import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { entryOf } from "@traycer-clients/shared/epic-lanes/__testing__/epic-index-fixtures";
import type { EpicIndexSearchTitlesResponse } from "@traycer/protocol/host/epic/index-questions";
import {
  createIndexLaneRig,
  disposeIndexLaneRig,
  type IndexLaneRig,
} from "@/lib/host/test-support/index-lane-session-rig";
import type { OpenEpicStoreHandle } from "@/stores/epics/open-epic/store";
import { IndexedSessionNoteBridge } from "@/providers/indexed-session-note-bridge";
import { useMaybeOpenEpicHandle } from "@/providers/use-open-epic-handle";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { useLastRequestStore } from "@/stores/task-bots/last-request-store";

const turns = vi.hoisted(() => ({
  listeners: new Set<
    (turn: { readonly epicId: string; readonly chatId: string }) => void
  >(),
}));
vi.mock("@/lib/chats/chat-turn-completions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  subscribeChatTurnCompletions: (
    onComplete: (turn: {
      readonly epicId: string;
      readonly chatId: string;
    }) => void,
  ) => {
    turns.listeners.add(onComplete);
    return () => {
      turns.listeners.delete(onComplete);
    };
  },
}));
vi.mock("@/lib/host", () => ({
  useHostBinding: () => null,
  useAuthService: () => ({
    revalidateCurrentContext: () => Promise.resolve({ kind: "valid" as const }),
  }),
}));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => null,
}));
vi.mock("@/lib/host/use-durable-stream-transport", async () => {
  const { fakeDurableStreamTransports } =
    await import("@/lib/host/test-support/fake-durable-stream-transport");
  return {
    useDurableStreamTransportFactory: () =>
      fakeDurableStreamTransports().opener,
  };
});
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "host-test",
  useDerivedEffectiveHostId: () => "host-test",
}));

const EPIC_ID = "epic-indexed-note";
const EARLIER_NOTE = { goal: "Earlier goal", standing: null };

let rig: IndexLaneRig;

function answer(
  titles: ReadonlyArray<string>,
  nextCursor: string | null,
): EpicIndexSearchTitlesResponse {
  return {
    kind: "answer",
    hits: titles.map((title) => ({
      artifact: entryOf(`id-${title}`, { title }).artifact,
      ancestors: [],
    })),
    nextCursor,
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

function note() {
  const { byTaskId } = useLastRequestStore.getState();
  return Object.hasOwn(byTaskId, EPIC_ID) ? byTaskId[EPIC_ID].note : null;
}

function searches(): number {
  return rig.questions.requests("searchTitles").length;
}

async function finishTurn(epicId: string): Promise<void> {
  await act(async () => {
    turns.listeners.forEach((listener) => {
      listener({ epicId, chatId: "bot-1" });
    });
    await vi.advanceTimersByTimeAsync(0);
  });
}

/** The app's bridge beside an open task's tab, which holds its session. */
function AppWithOpenTask(props: { readonly children: ReactNode }): ReactNode {
  return (
    <rig.Wrapper>
      <IndexedSessionNoteBridge />
      {props.children}
    </rig.Wrapper>
  );
}

function mount() {
  return renderHook(() => useMaybeOpenEpicHandle(), {
    wrapper: AppWithOpenTask,
  });
}

/**
 * Stands in for the artifact lane: the document's body is there as soon as
 * it is leased.
 */
function serveBody(handle: OpenEpicStoreHandle | null, line: string) {
  if (handle === null) throw new Error("the task has not opened");
  const fragment = new Y.Doc().getXmlFragment("body");
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText(line)]);
  fragment.insert(0, [paragraph]);
  const releaseBody = vi.fn();
  const acquire = vi.fn((_artifactId: string) => releaseBody);
  const releaseRecord = vi.fn();
  const holdRecord = vi
    .spyOn(handle, "holdArtifactRecord")
    .mockReturnValue(releaseRecord);
  act(() => {
    handle.store.setState({
      getArtifactBodyDocKey: () => "room",
      getArtifactFragment: () => fragment,
      acquireArtifactBodyLease: acquire,
    });
  });
  return { acquire, holdRecord, releaseBody, releaseRecord };
}

beforeEach(() => {
  vi.useFakeTimers();
  turns.listeners.clear();
  rig = createIndexLaneRig({ epicId: EPIC_ID, tabId: "tab-note", lane: true });
  useLastRequestStore.setState({ viewerId: "user-1", byTaskId: {} });
});

afterEach(() => {
  cleanup();
  disposeIndexLaneRig();
  useLastRequestStore.setState({ viewerId: null, byTaskId: {}, byViewer: {} });
  vi.useRealTimers();
});

describe("the note of a task read page by page", () => {
  it("is found by its title, held and read, and let go when the tab closes", async () => {
    const held = rig.questions.holdNext("searchTitles");
    const view = mount();
    await settle();
    const body = serveBody(view.result.current, "Goal: Export reports");

    held.release(answer(["Session summary draft", "session SUMMARY "], "more"));
    await settle();

    expect(rig.questions.requests("searchTitles")[0]?.query).toBe(
      "Session summary",
    );
    expect(body.holdRecord).toHaveBeenCalledExactlyOnceWith(
      "id-session SUMMARY ",
    );
    expect(body.acquire).toHaveBeenCalledExactlyOnceWith("id-session SUMMARY ");
    expect(note()).toEqual({ goal: "Export reports", standing: null });
    expect(body.releaseRecord).not.toHaveBeenCalled();
    expect(body.releaseBody).not.toHaveBeenCalled();

    act(() => {
      useEpicCanvasStore.setState({ openTabOrder: [] });
    });
    expect(body.releaseRecord).toHaveBeenCalledOnce();
    expect(body.releaseBody).toHaveBeenCalledOnce();
  });

  it("is asked for again when a bot of this task finishes a turn", async () => {
    rig.questions.answer("searchTitles", answer([], null));
    mount();
    await settle();
    expect(searches()).toBe(1);

    await finishTurn("another-task");
    expect(searches()).toBe(1);

    await finishTurn(EPIC_ID);
    expect(searches()).toBe(2);
  });

  it.each([
    {
      says: "no title is the note's and there is no next page",
      reply: answer(["Session summary draft"], null),
      kept: null,
    },
    {
      says: "no title is the note's but there is a next page",
      reply: answer(["Session summary draft"], "more"),
      kept: EARLIER_NOTE,
    },
    {
      says: "it cannot answer",
      reply: { kind: "unavailable", reason: "notOpen" } as const,
      kept: EARLIER_NOTE,
    },
  ])("leaves the right note when the answer says $says", async (row) => {
    useLastRequestStore.getState().setNote(EPIC_ID, EARLIER_NOTE, 1);
    rig.questions.answer("searchTitles", row.reply);
    mount();
    await settle();

    expect(searches()).toBe(1);
    expect(note()).toEqual(row.kept);
  });
});
