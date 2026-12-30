import { z } from "zod";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  basePersistOptions,
  installCrossWindowRehydrate,
  persistKey,
  STORE_KEYS,
} from "@/lib/persist";
import { useAuthStore } from "@/stores/auth/auth-store";
import type { SessionNote } from "./session-note";

/** The person's newest message in one of a task's chats, as this device last saw it. */
export interface LastRequest {
  readonly chatId: string;
  /** The computer the chat was read from, which opens it again. */
  readonly hostId: string;
  readonly messageId: string;
  /** When the message was sent. */
  readonly at: number;
  /** One line, shortened; empty for a message with no text of its own. */
  readonly text: string;
}

/** What Claude wrote about a task, for the request it was written for. */
export interface TaskSummary {
  readonly goal: string;
  readonly request: string;
  readonly messageId: string;
}

export interface TaskRequests {
  /** `null` once the request was withdrawn, or before one was seen. */
  readonly request: LastRequest | null;
  /** The message the task was created with; `null` until the task was open here. */
  readonly startedWith: string | null;
  /** `null` until one is written; its `request` is stale once the request moves on. */
  readonly summary: TaskSummary | null;
  /**
   * When `request` or `summary` was written on this device. Windows merge on this and not
   * on `request.at`: undoing a message puts an older request in its place.
   */
  readonly recordedAt: number;
  /** What the task's note says, as last read here; `null` for no note. */
  readonly note: SessionNote | null;
  /** When `note` was written on this device, `0` if never; windows merge on it. */
  readonly noteAt: number;
}

type RequestsByTask = Readonly<Record<string, TaskRequests>>;
type RequestsByViewer = Readonly<Record<string, RequestsByTask>>;

export interface LastRequestState {
  /** Every signed-in person's entries on this device, by user id. */
  readonly byViewer: RequestsByViewer;
  /** The signed-in person, or `null` while nobody is. */
  readonly viewerId: string | null;
  /** The signed-in person's entries, by task id; empty while nobody is. */
  readonly byTaskId: RequestsByTask;
  readonly setRequest: (
    taskId: string,
    request: LastRequest | null,
    now: number,
  ) => void;
  readonly setStartedWith: (taskId: string, text: string, now: number) => void;
  /** Dropped when the task's request is no longer the one it was written for. */
  readonly setSummary: (
    taskId: string,
    summary: TaskSummary,
    now: number,
  ) => void;
  /** Records what the task's note says; `null` once the task has none. */
  readonly setNote: (
    taskId: string,
    note: SessionNote | null,
    now: number,
  ) => void;
  /** Withdraws the task's request when it is in `chatId`. */
  readonly forgetChat: (taskId: string, chatId: string, now: number) => void;
  readonly forgetTasks: (taskIds: ReadonlyArray<string>) => void;
}

/** The longest request kept, in UTF-16 units. */
export const LAST_REQUEST_MAX_CHARS = 400;

/** The most tasks kept for each person; the longest untouched go first. */
export const LAST_REQUEST_MAX_TASKS = 200;

const LAST_REQUEST_PERSIST_KEY = persistKey(STORE_KEYS.taskLastRequests);

const NO_REQUESTS: RequestsByTask = {};

const taskRequestsSchema = z.object({
  request: z
    .object({
      chatId: z.string(),
      hostId: z.string(),
      messageId: z.string(),
      at: z.number(),
      text: z.string(),
    })
    .nullable(),
  startedWith: z.string().nullable(),
  // An entry the 1.5 app saved may carry a summary, and never a note.
  summary: z
    .object({
      goal: z.string(),
      request: z.string(),
      messageId: z.string(),
    })
    .nullable()
    .default(null),
  recordedAt: z.number(),
  note: z
    .object({ goal: z.string().nullable(), standing: z.string().nullable() })
    .nullable()
    .default(null),
  noteAt: z.number().default(0),
});

const persistedSchema = z.object({
  byViewer: z.record(z.string(), z.record(z.string(), z.unknown())),
});

/** `text` on one line, cut to {@link LAST_REQUEST_MAX_CHARS} with a mark where it was cut. */
export function requestExcerpt(text: string): string {
  const line = text.replace(/\s+/gu, " ").trim();
  if (line.length <= LAST_REQUEST_MAX_CHARS) return line;
  const cut = line.slice(0, LAST_REQUEST_MAX_CHARS - 1);
  // The cut can fall inside a surrogate pair; half of one draws as a broken glyph.
  const whole = /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
  return `${whole.trimEnd()}…`;
}

function requestsOf(
  byViewer: RequestsByViewer,
  viewerId: string | null,
): RequestsByTask {
  if (viewerId === null || !Object.hasOwn(byViewer, viewerId))
    return NO_REQUESTS;
  return byViewer[viewerId];
}

function entryOf(
  byTaskId: RequestsByTask,
  taskId: string,
): TaskRequests | null {
  return Object.hasOwn(byTaskId, taskId) ? byTaskId[taskId] : null;
}

function sameRequest(
  left: LastRequest | null,
  right: LastRequest | null,
): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.chatId === right.chatId &&
    left.hostId === right.hostId &&
    left.messageId === right.messageId &&
    left.at === right.at &&
    left.text === right.text
  );
}

function sameNote(
  left: SessionNote | null,
  right: SessionNote | null,
): boolean {
  if (left === null || right === null) return left === right;
  return left.goal === right.goal && left.standing === right.standing;
}

function sameEntry(left: TaskRequests, right: TaskRequests | null): boolean {
  return (
    right !== null &&
    left.recordedAt === right.recordedAt &&
    left.startedWith === right.startedWith &&
    sameRequest(left.request, right.request) &&
    left.noteAt === right.noteAt &&
    sameNote(left.note, right.note)
  );
}

function withinLimit(byTaskId: RequestsByTask): RequestsByTask {
  const entries: ReadonlyArray<[string, TaskRequests]> =
    Object.entries(byTaskId);
  if (entries.length <= LAST_REQUEST_MAX_TASKS) return byTaskId;
  return Object.fromEntries(
    [...entries]
      .sort(([, left], [, right]) => right.recordedAt - left.recordedAt)
      .slice(0, LAST_REQUEST_MAX_TASKS),
  );
}

/** The viewer's entries replaced by `byTaskId`; nothing while nobody is signed in. */
function withViewerRequests(
  state: LastRequestState,
  byTaskId: RequestsByTask,
): Partial<LastRequestState> | null {
  if (state.viewerId === null) return null;
  const kept = withinLimit(byTaskId);
  return {
    byTaskId: kept,
    byViewer: { ...state.byViewer, [state.viewerId]: kept },
  };
}

function readPersistedByViewer(persisted: unknown): RequestsByViewer {
  const parsed = persistedSchema.safeParse(persisted);
  if (!parsed.success) return {};
  const byViewer: Record<string, RequestsByTask> = {};
  for (const [viewerId, stored] of Object.entries(parsed.data.byViewer)) {
    const byTaskId: Record<string, TaskRequests> = {};
    for (const [taskId, value] of Object.entries(stored)) {
      const entry = taskRequestsSchema.safeParse(value);
      if (entry.success) byTaskId[taskId] = entry.data;
    }
    byViewer[viewerId] = byTaskId;
  }
  return byViewer;
}

/**
 * Set by a rehydrate that kept entries storage does not hold, until this
 * window writes them back.
 */
let storageBehind = false;

/**
 * Storage's entries with this window's later writes kept, entry by entry, so
 * another window's write of an older copy never loses a newer request.
 */
function mergedRequests(
  current: RequestsByViewer,
  persisted: unknown,
): RequestsByViewer {
  const stored = readPersistedByViewer(persisted);
  const merged: Record<string, RequestsByTask> = { ...stored };
  const viewers: ReadonlyArray<[string, RequestsByTask]> =
    Object.entries(current);
  for (const [viewerId, held] of viewers) {
    const storedByTask = requestsOf(stored, viewerId);
    const byTaskId: Record<string, TaskRequests> = { ...storedByTask };
    const tasks: ReadonlyArray<[string, TaskRequests]> = Object.entries(held);
    for (const [taskId, entry] of tasks) {
      const other = entryOf(storedByTask, taskId);
      const later =
        other === null || entry.recordedAt > other.recordedAt ? entry : other;
      const noted =
        other === null || entry.noteAt > other.noteAt ? entry : other;
      byTaskId[taskId] = {
        ...later,
        note: noted.note,
        noteAt: noted.noteAt,
        startedWith:
          later.startedWith ?? entry.startedWith ?? other?.startedWith ?? null,
      };
    }
    const kept = withinLimit(byTaskId);
    merged[viewerId] = kept;
    const keptTasks: ReadonlyArray<[string, TaskRequests]> =
      Object.entries(kept);
    if (
      keptTasks.some(
        ([taskId, entry]) => !sameEntry(entry, entryOf(storedByTask, taskId)),
      )
    ) {
      storageBehind = true;
    }
  }
  return merged;
}

/**
 * The person's last request in each task, what the task started with and what
 * its note says, on this device alone: the host serves none of them for a task
 * that is not open. `last-request-recorder.ts` writes the request from the chats
 * this window loads, and `session-note-recorder.ts` the note.
 */
export const useLastRequestStore = create<LastRequestState>()(
  persist(
    (set, get) => {
      // `persist` writes the whole map on every `set`, so an action that
      // changes nothing must not call it: the write would put this window's
      // older entries over a newer one another window has just stored.
      const write = (next: Partial<LastRequestState> | null): void => {
        if (next !== null) set(next);
      };
      const setRequest: LastRequestState["setRequest"] = (
        taskId,
        request,
        now,
      ) => {
        const state = get();
        const entry = entryOf(state.byTaskId, taskId);
        if (sameRequest(entry?.request ?? null, request)) return;
        write(
          withViewerRequests(state, {
            ...state.byTaskId,
            [taskId]: {
              request,
              startedWith: entry?.startedWith ?? null,
              summary: entry?.summary ?? null,
              recordedAt: now,
              note: entry?.note ?? null,
              noteAt: entry?.noteAt ?? 0,
            },
          }),
        );
      };
      return {
        byViewer: {},
        viewerId: useAuthStore.getState().profile?.userId ?? null,
        byTaskId: NO_REQUESTS,
        setRequest,
        setStartedWith: (taskId, text, now) => {
          const state = get();
          const entry = entryOf(state.byTaskId, taskId);
          const startedWith = requestExcerpt(text);
          if (startedWith.length === 0 || entry?.startedWith === startedWith)
            return;
          write(
            withViewerRequests(state, {
              ...state.byTaskId,
              [taskId]: {
                request: entry?.request ?? null,
                startedWith,
                summary: entry?.summary ?? null,
                recordedAt: entry?.recordedAt ?? now,
                note: entry?.note ?? null,
                noteAt: entry?.noteAt ?? 0,
              },
            }),
          );
        },
        setSummary: (taskId, summary, now) => {
          const state = get();
          const entry = entryOf(state.byTaskId, taskId);
          if (entry?.request?.messageId !== summary.messageId) return;
          write(
            withViewerRequests(state, {
              ...state.byTaskId,
              [taskId]: {
                ...entry,
                summary: {
                  goal: requestExcerpt(summary.goal),
                  request: requestExcerpt(summary.request),
                  messageId: summary.messageId,
                },
                recordedAt: now,
              },
            }),
          );
        },
        setNote: (taskId, note, now) => {
          const state = get();
          const entry = entryOf(state.byTaskId, taskId);
          const kept =
            note === null
              ? null
              : {
                  goal: note.goal === null ? null : requestExcerpt(note.goal),
                  standing:
                    note.standing === null
                      ? null
                      : requestExcerpt(note.standing),
                };
          if (sameNote(entry?.note ?? null, kept)) return;
          write(
            withViewerRequests(state, {
              ...state.byTaskId,
              [taskId]: {
                request: entry?.request ?? null,
                startedWith: entry?.startedWith ?? null,
                summary: entry?.summary ?? null,
                recordedAt: entry?.recordedAt ?? now,
                note: kept,
                noteAt: now,
              },
            }),
          );
        },
        forgetChat: (taskId, chatId, now) => {
          const state = get();
          const entry = entryOf(state.byTaskId, taskId);
          if (entry?.request?.chatId !== chatId) return;
          // The summary was written from the deleted chat, so it goes too.
          write(
            withViewerRequests(state, {
              ...state.byTaskId,
              [taskId]: {
                ...entry,
                request: null,
                summary: null,
                recordedAt: now,
              },
            }),
          );
        },
        forgetTasks: (taskIds) => {
          const state = get();
          const gone = new Set(taskIds);
          const entries: ReadonlyArray<[string, TaskRequests]> = Object.entries(
            state.byTaskId,
          );
          const kept = entries.filter(([taskId]) => !gone.has(taskId));
          if (kept.length === entries.length) return;
          write(withViewerRequests(state, Object.fromEntries(kept)));
        },
      };
    },
    {
      ...basePersistOptions(LAST_REQUEST_PERSIST_KEY),
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ byViewer: state.byViewer }),
      merge: (persisted, current) => {
        const byViewer = mergedRequests(current.byViewer, persisted);
        return {
          ...current,
          byViewer,
          byTaskId: requestsOf(byViewer, current.viewerId),
        };
      },
    },
  ),
);

installCrossWindowRehydrate(useLastRequestStore, LAST_REQUEST_PERSIST_KEY);

useLastRequestStore.persist.onFinishHydration((state) => {
  if (!storageBehind) return;
  storageBehind = false;
  useLastRequestStore.setState({ byViewer: state.byViewer });
});

/**
 * The entries hold the person's own words, so signing out deletes them. Only a
 * named retirement is a sign-out: a failed attempt or a lost connection keeps
 * the account on this device.
 */
useAuthStore.subscribe((next, previous) => {
  const retired = next.namedRetirementAccountId;
  if (retired !== null && retired !== previous.namedRetirementAccountId) {
    const { byViewer } = useLastRequestStore.getState();
    if (Object.hasOwn(byViewer, retired)) {
      const { [retired]: _gone, ...kept } = byViewer;
      useLastRequestStore.setState({ byViewer: kept });
    }
  }
  const viewerId = next.profile?.userId ?? null;
  if (viewerId === useLastRequestStore.getState().viewerId) return;
  useLastRequestStore.setState((state) => ({
    viewerId,
    byTaskId: requestsOf(state.byViewer, viewerId),
  }));
});

/** What this device knows of the person's requests in `taskId`; `null` for nothing. */
export function useTaskRequests(taskId: string): TaskRequests | null {
  return useLastRequestStore((state) => entryOf(state.byTaskId, taskId));
}
