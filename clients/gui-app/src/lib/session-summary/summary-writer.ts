import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import type { HostRpcRegistry } from "@/lib/host";
import { appLogger, describeLogError } from "@/lib/logger";
import {
  useLastRequestStore,
  type LastRequest,
} from "@/stores/session-summary/last-request-store";
import { parseSummary, summaryCommand } from "./summary-command";
import {
  ONE_OFF_SHELL_RESPONSE_TIMEOUT_MS,
  SUMMARY_COMMAND_TIMEOUT_MS,
} from "./summary-response-timeout";

export interface SummaryWriter {
  /** Writes the summary of a request that has none; tried once per request. */
  readonly writeMissing: (taskId: string) => void;
  /** Writes the summary again, now that the conversation says more. */
  readonly rewrite: (taskId: string) => void;
  /** Stops writing; a summary still on its way is dropped. */
  readonly dispose: () => void;
}

interface TaskRun {
  readonly messageId: string;
  /** Whether the conversation moved on while the summary was being written. */
  readonly again: boolean;
}

function requestIn(taskId: string): LastRequest | null {
  const { byTaskId } = useLastRequestStore.getState();
  return Object.hasOwn(byTaskId, taskId) ? byTaskId[taskId].request : null;
}

async function writeSummary(
  client: HostClient<HostRpcRegistry>,
  taskId: string,
  request: LastRequest,
  isDisposed: () => boolean,
): Promise<void> {
  const { viewerId, byTaskId } = useLastRequestStore.getState();
  const { startedWith, summary } = byTaskId[taskId];
  const [{ transcript }, { scratchDirectory }] = await Promise.all([
    client.request("agent.getTranscript", {
      epicId: taskId,
      agentId: request.chatId,
    }),
    // Only the task's scratch folder is wanted, which comes with any path.
    client.request("host.resolveRepoPaths", {
      epicId: taskId,
      identity: { kind: "workspace", workspacePath: "/" },
    }),
  ]);
  const result = await client.requestWithResponseTimeout(
    "host.oneOffShell.run",
    {
      epicId: taskId,
      command: summaryCommand({
        transcript,
        currentGoal: summary?.goal ?? null,
        startedWith,
        lastRequest: request.text,
      }),
      cwd: scratchDirectory,
      timeoutMs: SUMMARY_COMMAND_TIMEOUT_MS,
    },
    ONE_OFF_SHELL_RESPONSE_TIMEOUT_MS,
  );
  const text = result.exitCode === 0 ? parseSummary(result.stdout) : null;
  if (text === null) {
    appLogger.debug("[session-summary] no summary was written", {
      exitCode: result.exitCode,
      timedOut: result.timedOut,
    });
    return;
  }
  const requests = useLastRequestStore.getState();
  if (isDisposed() || requests.viewerId !== viewerId) return;
  requests.setSummary(
    taskId,
    { ...text, messageId: request.messageId },
    Date.now(),
  );
}

/**
 * Has each conversation's own computer write its summary, one at a time per
 * task. A computer that cannot (no Claude Code, not signed in, no POSIX shell)
 * leaves the person's own messages in place.
 */
export function createSummaryWriter(
  resolveClient: (hostId: string) => HostClient<HostRpcRegistry> | null,
): SummaryWriter {
  const running = new Map<string, TaskRun>();
  const triedMessageIds = new Map<string, string>();
  let disposed = false;

  const run = (taskId: string): void => {
    const request = requestIn(taskId);
    if (disposed || request === null) return;
    const current = running.get(taskId);
    if (current !== undefined) {
      running.set(taskId, { ...current, again: true });
      return;
    }
    const client = resolveClient(request.hostId);
    if (client === null) return;
    triedMessageIds.set(taskId, request.messageId);
    running.set(taskId, { messageId: request.messageId, again: false });
    void writeSummary(client, taskId, request, () => disposed)
      .catch((error: unknown) => {
        appLogger.debug("[session-summary] writing failed", {
          error: describeLogError(error),
        });
      })
      .finally(() => {
        const again = running.get(taskId)?.again === true;
        running.delete(taskId);
        if (again) run(taskId);
      });
  };

  return {
    writeMissing: (taskId) => {
      const request = requestIn(taskId);
      if (request === null) return;
      const { summary } = useLastRequestStore.getState().byTaskId[taskId];
      if (
        summary?.messageId === request.messageId ||
        triedMessageIds.get(taskId) === request.messageId ||
        running.get(taskId)?.messageId === request.messageId
      ) {
        return;
      }
      run(taskId);
    },
    rewrite: run,
    dispose: () => {
      disposed = true;
    },
  };
}
