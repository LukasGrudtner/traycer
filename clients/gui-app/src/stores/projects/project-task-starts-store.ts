/**
 * What became of each request to start a task, on this computer: one Local
 * Storage key per request, so that windows never write over each other's.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";

import { persistKey } from "@/lib/persist";

/**
 * The most requests remembered. Started ones go first, the longest untouched
 * of them first: their task is found again by looking, while a failed or
 * dismissed one that is forgotten could be started unasked.
 */
const TASK_STARTS_MAX_COUNT = 500;

const KEY_PREFIX = persistKey("project-task-starts:");

const startSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("starting") }),
  z.object({
    status: z.literal("started"),
    /** Who was signed in: the record itself is the device's. */
    accountId: z.string().nullable(),
    taskId: z.string(),
    chatId: z.string(),
    hostId: z.string(),
    /** The task's own new branches. */
    branches: z.array(z.string()),
    /** Whether the task is in the project. */
    filed: z.boolean(),
    labels: z.array(z.string()),
    /** Asked for, and the person has no such label. */
    unknownLabels: z.array(z.string()),
    failedLabels: z.array(z.string()),
    /**
     * What became of the task's first message, the brief: `unconfirmed` until
     * the host says the agent's turn began (`confirmed`) or the message is back
     * in the task's composer unsent, with nothing left to send it
     * (`withdrawn`). `taskGone`: the task no longer exists.
     */
    firstMessage: z.enum([
      "unconfirmed",
      "confirmed",
      "withdrawn",
      "taskGone",
    ]),
  }),
  z.object({ status: z.literal("failed"), reason: z.string() }),
  z.object({ status: z.literal("dismissed") }),
]);

export type ProjectTaskStart = z.infer<typeof startSchema>;

const recordSchema = z.object({
  start: startSchema,
  /**
   * `null` unless a create was sent that nothing has said made no task: then
   * when it was last possibly on its way, stamped as it leaves and again when
   * the call gives up on it. While set, the task is looked for before the
   * request is reported failed or set aside, and no other create is sent
   * unless that look finds none.
   */
  createSentAt: z.number().nullable(),
  /** The new branch asked for in each folder, by path. */
  branchByPath: z.record(z.string(), z.string()),
  updatedAt: z.number(),
});

const unconfirmedSchema = z.object({
  requestId: z.string(),
  taskId: z.string(),
  chatId: z.string(),
  hostId: z.string(),
});

export type ProjectTaskStartRecord = z.infer<typeof recordSchema>;

/**
 * Stands for an entry that cannot be read. It may have been anything, a create
 * sent included, so it is not taken for a request never made: its task is
 * looked for before anything else, and only a click may then make one.
 */
const UNREADABLE: ProjectTaskStartRecord = {
  start: {
    status: "failed",
    reason: "What became of an earlier start of this task could not be read.",
  },
  createSentAt: 0,
  branchByPath: {},
  updatedAt: 0,
};

const listeners = new Set<() => void>();
/** The last reading of each key, so that unchanged data keeps its identity. */
const readings = new Map<
  string,
  { readonly raw: string; readonly record: ProjectTaskStartRecord }
>();

export function readTaskStart(
  requestId: string,
): ProjectTaskStartRecord | null {
  return readKey(`${KEY_PREFIX}${requestId}`);
}

/** Answers `false` when storage refused it, and nothing changed. */
export function writeTaskStart(
  requestId: string,
  record: ProjectTaskStartRecord,
): boolean {
  const key = `${KEY_PREFIX}${requestId}`;
  const added = window.localStorage.getItem(key) === null;
  try {
    window.localStorage.setItem(key, JSON.stringify(record));
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return false;
  }
  if (added) prune();
  for (const listener of listeners) listener();
  return true;
}

/** Where the request stands, or `null` when this computer has no record. */
export function useProjectTaskStart(
  requestId: string,
): ProjectTaskStart | null {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => readTaskStart(requestId)?.start ?? null, [requestId]),
  );
}

/** A started task whose first message is still to be confirmed. */
export interface UnconfirmedTaskStart {
  readonly requestId: string;
  readonly taskId: string;
  readonly chatId: string;
  readonly hostId: string;
}

/** Those `accountId` started. */
export function useUnconfirmedTaskStarts(
  accountId: string | null,
): ReadonlyArray<UnconfirmedTaskStart> {
  // A string, so that an unchanged list keeps its identity.
  const listed = useSyncExternalStore(
    subscribe,
    useCallback(() => readUnconfirmedTaskStarts(accountId), [accountId]),
  );
  return useMemo(
    () => z.array(unconfirmedSchema).parse(JSON.parse(listed)),
    [listed],
  );
}

/** Records how a started task's first message ended up. */
export function settleTaskStartFirstMessage(
  requestId: string,
  firstMessage: "confirmed" | "withdrawn" | "taskGone",
): void {
  const record = readTaskStart(requestId);
  if (record?.start.status !== "started") return;
  if (record.start.firstMessage !== "unconfirmed") return;
  writeTaskStart(requestId, {
    ...record,
    start: { ...record.start, firstMessage },
    updatedAt: Date.now(),
  });
}

function readUnconfirmedTaskStarts(accountId: string | null): string {
  return JSON.stringify(
    storedKeys()
      .sort()
      .flatMap((key) => {
        const start = readKey(key)?.start;
        if (start?.status !== "started") return [];
        if (start.accountId !== accountId) return [];
        if (start.firstMessage !== "unconfirmed") return [];
        const { taskId, chatId, hostId } = start;
        const requestId = key.slice(KEY_PREFIX.length);
        return [{ requestId, taskId, chatId, hostId }];
      }),
  );
}

function storedKeys(): string[] {
  return Array.from({ length: window.localStorage.length }, (_, index) =>
    window.localStorage.key(index),
  ).flatMap((key) => (key?.startsWith(KEY_PREFIX) === true ? [key] : []));
}

function subscribe(listener: () => void): () => void {
  // Another window's write.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function readKey(key: string): ProjectTaskStartRecord | null {
  const raw = window.localStorage.getItem(key);
  if (raw === null) return null;
  const last = readings.get(key);
  if (last?.raw === raw) return last.record;
  const record = parseRecord(raw);
  readings.set(key, { raw, record });
  return record;
}

function parseRecord(raw: string): ProjectTaskStartRecord {
  try {
    return recordSchema.safeParse(JSON.parse(raw)).data ?? UNREADABLE;
  } catch {
    return UNREADABLE;
  }
}

/** A request still starting is kept whatever its age. */
function prune(): void {
  const keys = storedKeys();
  const excess = keys.length - TASK_STARTS_MAX_COUNT;
  if (excess <= 0) return;
  keys
    .flatMap((key) => {
      const record = readKey(key);
      if (record?.start.status === "starting") return [];
      // A dismissed or unsettled one outlives the started ones.
      const keep =
        record === null || record.start.status === "started" ? 0 : 1;
      return [{ key, keep, updatedAt: record?.updatedAt ?? 0 }];
    })
    .sort(
      (left, right) =>
        left.keep - right.keep || left.updatedAt - right.updatedAt,
    )
    .slice(0, excess)
    .forEach(({ key }) => {
      window.localStorage.removeItem(key);
      readings.delete(key);
    });
}
