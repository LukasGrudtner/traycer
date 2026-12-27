import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { HostRpcRegistry } from "@/lib/host";
import { basePersistOptions, persistKey, STORE_KEYS } from "@/lib/persist";
import { installCrossWindowRehydrate } from "@/lib/persist/cross-window-rehydrate";
import type { DoneWorktreeLosses } from "@/lib/worktree/done-worktree-verdict";

/** One wish to delete a done task's worktrees. */
export interface DoneWorktreeRequest {
  readonly taskId: string;
  /**
   * `marked` follows marking a task done; `asked` is the person's own "Delete
   * worktree…", who is told when nothing is deleted.
   */
  readonly trigger: "marked" | "asked";
  /** The account's labels, read to confirm the task is done. */
  readonly organizationClient: HostClient<HostRpcRegistry>;
  readonly organizationHostId: string | null;
  readonly userId: string | null;
  /** The label command still to be saved, `null` where there is none. */
  readonly commandId: string | null;
}

export interface DoneWorktreeQuestionItem extends DoneWorktreeLosses {
  readonly key: string;
  readonly repoLabel: string;
  readonly branch: string | null;
  readonly computer: string;
  readonly agentWorking: boolean;
}

export interface DoneWorktreeQuestion {
  readonly taskId: string;
  readonly userId: string | null;
  readonly taskName: string;
  readonly items: readonly DoneWorktreeQuestionItem[];
  /** Asked again: what changed since the person answered, a sentence each. */
  readonly changes: readonly string[];
  /** The task's other worktrees this run has already deleted. */
  readonly deleted: number;
}

export type DoneWorktreeAnswer = "delete" | "keep";

export interface PendingDoneWorktreeQuestion extends DoneWorktreeQuestion {
  /** Each asking is its own dialog. */
  readonly id: string;
  readonly answer: (answer: DoneWorktreeAnswer) => void;
}

interface DoneWorktreeState {
  /**
   * The computers a done task's worktree was last seen or expected on, so it
   * is still said to be kept while one of them cannot be reached.
   */
  readonly keptHostIdsByTaskId: Readonly<
    Partial<Record<string, readonly string[]>>
  >;
  /** How often each task's cleanups were called off. */
  readonly cancellations: Readonly<Partial<Record<string, number>>>;
  readonly queued: readonly DoneWorktreeRequest[];
  readonly runningTaskIds: readonly string[];
  readonly questions: readonly PendingDoneWorktreeQuestion[];
}

const PERSIST_KEY = persistKey(STORE_KEYS.doneWorktrees);

function parseKept(
  persisted: unknown,
): DoneWorktreeState["keptHostIdsByTaskId"] {
  if (persisted === null || typeof persisted !== "object") return {};
  if (!("keptHostIdsByTaskId" in persisted)) return {};
  const kept = persisted.keptHostIdsByTaskId;
  if (kept === null || typeof kept !== "object") return {};
  return Object.fromEntries(
    Object.entries(kept).flatMap(([taskId, hostIds]: [string, unknown]) =>
      Array.isArray(hostIds)
        ? [[taskId, hostIds.filter((id) => typeof id === "string")]]
        : [],
    ),
  );
}

export const useDoneWorktreeStore = create<DoneWorktreeState>()(
  persist(
    (): DoneWorktreeState => ({
      keptHostIdsByTaskId: {},
      cancellations: {},
      queued: [],
      runningTaskIds: [],
      questions: [],
    }),
    {
      ...basePersistOptions(PERSIST_KEY),
      storage: createJSONStorage(() => window.localStorage),
      partialize: (state) => ({
        keptHostIdsByTaskId: state.keptHostIdsByTaskId,
      }),
      merge: (persisted, current) => ({
        ...current,
        keptHostIdsByTaskId: parseKept(persisted),
      }),
    },
  ),
);

installCrossWindowRehydrate(useDoneWorktreeStore, PERSIST_KEY);

export function requestDoneWorktreeCleanup(request: DoneWorktreeRequest): void {
  useDoneWorktreeStore.setState((state) => ({
    queued: [
      ...state.queued.filter((queued) => queued.taskId !== request.taskId),
      request,
    ],
  }));
}

/** Takes a task's queued request to run it, `null` while one is running. */
export function startDoneWorktreeRequest(
  taskId: string,
): DoneWorktreeRequest | null {
  const { queued, runningTaskIds } = useDoneWorktreeStore.getState();
  const request = queued.find((entry) => entry.taskId === taskId);
  if (request === undefined || runningTaskIds.includes(taskId)) return null;
  useDoneWorktreeStore.setState({
    queued: queued.filter((entry) => entry !== request),
    runningTaskIds: [...runningTaskIds, taskId],
  });
  return request;
}

export function finishDoneWorktreeRequest(taskId: string): void {
  useDoneWorktreeStore.setState((state) => ({
    runningTaskIds: state.runningTaskIds.filter((id) => id !== taskId),
  }));
}

export function askAboutDoneWorktree(
  question: DoneWorktreeQuestion,
): Promise<DoneWorktreeAnswer> {
  return new Promise((resolve) => {
    const pending: PendingDoneWorktreeQuestion = {
      ...question,
      id: crypto.randomUUID(),
      answer: (answer) => {
        useDoneWorktreeStore.setState((state) => ({
          questions: state.questions.filter((entry) => entry !== pending),
        }));
        resolve(answer);
      },
    };
    useDoneWorktreeStore.setState((state) => ({
      questions: [...state.questions, pending],
    }));
  });
}

/** How often the task's cleanups were called off so far. */
export function doneWorktreeCancellations(taskId: string): number {
  return useDoneWorktreeStore.getState().cancellations[taskId] ?? 0;
}

/**
 * Calls off what is waiting or running for a task. A run compares the count it
 * started with, so one started afterwards is not affected.
 */
export function cancelDoneWorktreeCleanup(taskId: string): void {
  const { queued, questions, cancellations } = useDoneWorktreeStore.getState();
  useDoneWorktreeStore.setState({
    cancellations: {
      ...cancellations,
      [taskId]: doneWorktreeCancellations(taskId) + 1,
    },
    queued: queued.filter((entry) => entry.taskId !== taskId),
  });
  for (const question of questions) {
    if (question.taskId === taskId) question.answer("keep");
  }
}

export function setDoneWorktreeKept(
  taskId: string,
  hostId: string,
  kept: boolean,
): void {
  const { keptHostIdsByTaskId } = useDoneWorktreeStore.getState();
  const current = keptHostIdsByTaskId[taskId] ?? [];
  if (current.includes(hostId) === kept) return;
  const next = kept
    ? [...current, hostId]
    : current.filter((id) => id !== hostId);
  const { [taskId]: _replaced, ...others } = keptHostIdsByTaskId;
  useDoneWorktreeStore.setState({
    keptHostIdsByTaskId:
      next.length === 0 ? others : { ...others, [taskId]: next },
  });
}
