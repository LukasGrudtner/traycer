import { useEffect, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useConnectableHostIds } from "@/hooks/host/use-connectable-host-ids";
import { useHostDirectoryList } from "@/hooks/host/use-host-directory-list-query";
import { useWritePress } from "@/hooks/use-write-press";
import { useHostBinding } from "@/lib/host";
import { resolveNamedHostClient } from "@/lib/host/binding-host-client";
import { useWorktreeDeleteStreamTransportFactory } from "@/lib/host/use-worktree-delete-stream-transport";
import { appLogger } from "@/lib/logger";
import { runDoneWorktreeCleanup } from "@/lib/worktree/done-worktree-cleanup";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  finishDoneWorktreeRequest,
  startDoneWorktreeRequest,
  useDoneWorktreeStore,
  type DoneWorktreeQuestionItem,
  type PendingDoneWorktreeQuestion,
} from "@/stores/worktree/done-worktree-store";

/**
 * Deletes done tasks' worktrees and asks about them. Hosted by the shell:
 * marking a task done closes its tabs.
 */
export function DoneWorktreeHost(): ReactNode {
  const busy = useDoneWorktreeStore(
    (state) => state.queued.length > 0 || state.runningTaskIds.length > 0,
  );
  const question = useDoneWorktreeStore(
    (state) => state.questions.at(0) ?? null,
  );
  return (
    <>
      {busy ? <DoneWorktreeRunner /> : null}
      {question === null ? null : (
        <DoneWorktreeDialog key={question.id} question={question} />
      )}
    </>
  );
}

function DoneWorktreeRunner(): null {
  const queryClient = useQueryClient();
  const binding = useHostBinding();
  const openStreamTransport = useWorktreeDeleteStreamTransportFactory();
  const press = useWritePress();
  const directory = useHostDirectoryList().data;
  const { hostIds, resolved } = useConnectableHostIds();
  const queued = useDoneWorktreeStore((state) => state.queued);
  const running = useDoneWorktreeStore((state) => state.runningTaskIds);

  useEffect(() => {
    if (!resolved) return;
    for (const { taskId } of queued) {
      const request = startDoneWorktreeRequest(taskId);
      if (request === null) continue;
      void runDoneWorktreeCleanup(request, {
        queryClient,
        reachableHostIds: hostIds,
        knownHostIds: directory?.map((entry) => entry.hostId) ?? null,
        clientFor: (hostId) => resolveNamedHostClient(binding, hostId),
        hostLabel: (hostId) =>
          directory?.find((entry) => entry.hostId === hostId)?.label ??
          "the task's computer",
        hostPlace: (hostId) => {
          const entry = directory?.find((host) => host.hostId === hostId);
          if (entry === undefined) return "the task's computer";
          return entry.kind === "local" ? "this computer" : entry.label;
        },
        // A run dials as the sign-in it started on, never a later one.
        openStreamTransport: openStreamTransport(press()),
      })
        .catch((error: unknown) => {
          appLogger.error("[done-worktree] cleanup stopped", {}, error);
        })
        .finally(() => finishDoneWorktreeRequest(taskId));
    }
  }, [
    resolved,
    queued,
    running,
    queryClient,
    binding,
    openStreamTransport,
    press,
    directory,
    hostIds,
  ]);
  return null;
}

function DoneWorktreeDialog(props: {
  readonly question: PendingDoneWorktreeQuestion;
}): ReactNode {
  const { question } = props;
  const userId = useAuthStore((state) => state.contextMetadata?.userId ?? null);
  const keepRef = useRef<HTMLButtonElement>(null);
  // Another account's question is not this one's to answer.
  useEffect(() => {
    if (question.userId !== userId) question.answer("keep");
  }, [question, userId]);

  const { items, changes } = question;
  const copy = dialogCopy(question);
  const severalComputers = new Set(items.map((item) => item.computer)).size > 1;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) question.answer("keep");
      }}
    >
      <DialogContent
        layout="banded"
        showCloseButton={false}
        className="w-[min(92vw,28rem)] overflow-hidden sm:max-w-md"
        data-testid="done-worktree-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          keepRef.current?.focus();
        }}
      >
        <div className="flex min-w-0 items-start gap-3 p-5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <DialogTitle className="wrap-anywhere">{copy.title}</DialogTitle>
            {/* The whole body is the description, so that what would be lost
                is read out with the question. */}
            <DialogDescription asChild>
              <div className="max-h-[50vh] space-y-2 overflow-y-auto wrap-anywhere">
                {changes.length === 0 ? null : (
                  <p className="text-warning-foreground">
                    Something changed since you were last asked.{" "}
                    {changes.join(" ")}
                  </p>
                )}
                <p>{copy.intro}</p>
                {items.map((item) => (
                  <WorktreeLosses
                    key={item.key}
                    item={item}
                    named={items.length > 1}
                    computerNamed={severalComputers}
                  />
                ))}
                <p>{copy.consequence}</p>
              </div>
            </DialogDescription>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border/60 bg-foreground/3 px-5 py-3">
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={(event) => {
              // The second click of a double click that answered the question
              // before this one.
              if (event.detail > 1) return;
              question.answer("delete");
            }}
          >
            {copy.confirm}
          </Button>
          <Button
            ref={keepRef}
            type="button"
            size="sm"
            onClick={() => question.answer("keep")}
          >
            {items.length > 1 ? "Keep worktrees" : "Keep worktree"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** One worktree's own list of what deleting it would do. */
function WorktreeLosses(props: {
  readonly item: DoneWorktreeQuestionItem;
  readonly named: boolean;
  readonly computerNamed: boolean;
}): ReactNode {
  const { item, named, computerNamed } = props;
  const lines = [...item.stops, ...item.lost, ...item.mayBeLost, ...item.kept];
  const name = [
    item.repoLabel,
    item.branch ?? "no branch",
    ...(computerNamed ? [item.computer] : []),
  ].join(" · ");
  return (
    <div className="space-y-1">
      {named ? <p className="font-medium text-foreground">{name}</p> : null}
      <ul className="list-disc space-y-1 pl-5 text-foreground">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

interface DialogCopy {
  readonly title: string;
  readonly intro: string;
  readonly consequence: string;
  readonly confirm: string;
}

/** What the question says, claiming only what is known. */
function dialogCopy(question: PendingDoneWorktreeQuestion): DialogCopy {
  const { items, taskName } = question;
  const count = items.length;
  const agents = items.filter((item) => item.agentWorking).length;
  const running = items.filter((item) => item.stops.length > 0).length;
  const stops = running > 0;
  const losing = items.filter((item) => item.lost.length > 0).length;
  const name = taskName.charAt(0).toUpperCase() + taskName.slice(1);
  const deleting = count === 1 ? "Deleting it" : "Deleting them";
  const folders = count === 1 ? "the folder" : `the ${count} folders`;
  return {
    title: titleFor(count, agents, stops),
    intro: `${name} is marked as done. ${alreadyDeleted(question.deleted, count)}${situationFor(count, agents, running, losing)}`,
    consequence: `${deleting} ${stops ? "stops what is running and " : ""}removes ${folders}${losing > 0 ? " with the uncommitted changes" : ""}.${stops ? " Anything written there until it is stopped is deleted too." : ""} This cannot be undone. Writing in this task again will need another folder.`,
    confirm: confirmFor(count, stops),
  };
}

/** Says that the question is about what is left of the task's worktrees. */
function alreadyDeleted(deleted: number, left: number): string {
  if (deleted === 0) return "";
  const gone =
    deleted === 1
      ? "Another of its worktrees was already deleted."
      : `${deleted} of its other worktrees were already deleted.`;
  const rest =
    left === 1
      ? "This is about the remaining one."
      : `This is about the ${left} remaining.`;
  return `${gone} ${rest} `;
}

function titleFor(count: number, agents: number, stops: boolean): string {
  const trees = count === 1 ? "the worktree" : `the ${count} worktrees`;
  if (agents > 0 && count === 1) return `Stop the agent and delete ${trees}?`;
  if (stops) return `Stop what is running and delete ${trees}?`;
  return count === 1
    ? "Keep this task's worktree?"
    : `Keep this task's ${count} worktrees?`;
}

/** "Its worktree has", or how many of several have. */
function whichOf(count: number, having: number): string {
  if (count === 1) return "Its worktree has";
  if (having === count) return "Its worktrees have";
  return `${having} of its ${count} worktrees ${having === 1 ? "has" : "have"}`;
}

function situationFor(
  count: number,
  agents: number,
  running: number,
  losing: number,
): string {
  const where = (having: number) =>
    count === 1 ? "its worktree" : `${having} of its ${count} worktrees`;
  if (agents > 0) return `An agent is still working in ${where(agents)}.`;
  if (running > 0) return `Something is still running in ${where(running)}.`;
  if (losing > 0) {
    return `${whichOf(count, losing)} work that exists nowhere else:`;
  }
  return count === 1
    ? "Check this before its worktree is deleted:"
    : "Check this before its worktrees are deleted:";
}

function confirmFor(count: number, stops: boolean): string {
  if (stops) {
    return count === 1 ? "Stop and delete" : `Stop and delete all ${count}`;
  }
  return count === 1 ? "Delete anyway" : `Delete all ${count} anyway`;
}
