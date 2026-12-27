import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { TraycerStartTask } from "@/markdown/traycer-start-task";

/** Why a card waits for the person. */
export type StartTaskWaitingReason =
  | { readonly kind: "app_closed" }
  | { readonly kind: "disconnected"; readonly computerLabel: string }
  | { readonly kind: "reply_cut" }
  | { readonly kind: "from_agent" }
  | { readonly kind: "agent_joined" }
  | { readonly kind: "not_from_person" }
  | { readonly kind: "switched_off" }
  | { readonly kind: "hour_limit" };

export type StartTaskCardState =
  /** The reply has no final id yet: nothing may be asked for. */
  | { readonly kind: "awaiting" }
  | { readonly kind: "starting" }
  | {
      readonly kind: "started";
      readonly branches: ReadonlyArray<string>;
      /** The project's name, then the task's labels. */
      readonly labels: ReadonlyArray<string>;
      /** Asked for, and the person has no such label. */
      readonly unknownLabels: ReadonlyArray<string>;
      readonly failedLabels: ReadonlyArray<string>;
      /** Whether the task is in the project. */
      readonly filed: boolean;
      /** `withdrawn`: unsent, in the task's composer. `taskGone`: deleted. */
      readonly firstMessage:
        | "unconfirmed"
        | "confirmed"
        | "withdrawn"
        | "taskGone";
    }
  | { readonly kind: "waiting"; readonly reason: StartTaskWaitingReason }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "dismissed" };

interface StartTaskCardViewProps {
  readonly task: TraycerStartTask;
  readonly state: StartTaskCardState;
  readonly briefOpen: boolean;
  readonly onBriefOpenChange: (open: boolean) => void;
  /** A click is being carried out. */
  readonly pending: boolean;
  /** "Start now" and "Try again". */
  readonly onStart: () => void;
  readonly onDismiss: () => void;
  readonly onOpenTask: () => void;
}

/**
 * A start block of the main chat's reply, as a card. Chat find reads its title
 * and brief (`data-find-skip` on the rest), reading aloud its title alone
 * (`data-spoken-skip`).
 */
export function StartTaskCardView(props: StartTaskCardViewProps): ReactNode {
  const { task, state } = props;
  return (
    <CardFrame title={task.title} actions={<CardActions {...props} />}>
      <div data-find-skip="" className="flex flex-col gap-1.5">
        <CardStatus state={state} />
      </div>
      {state.kind === "dismissed" ? null : (
        <Brief
          brief={task.brief}
          open={props.briefOpen}
          onOpenChange={props.onBriefOpenChange}
        />
      )}
    </CardFrame>
  );
}

/** A block the main chat is still writing: nothing to act on yet. */
export function StartTaskWritingView(props: {
  readonly title: string;
}): ReactNode {
  return (
    <CardFrame title={props.title} actions={null}>
      <p data-find-skip="">The main chat is still writing this.</p>
    </CardFrame>
  );
}

function CardFrame(props: {
  readonly title: string;
  readonly actions: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      role="group"
      aria-label={props.title}
      data-quote-exclude=""
      className="my-2 flex w-full max-w-lg flex-col gap-2 rounded-lg border border-border/60 bg-card px-3 py-2.5 first:mt-0"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-ui-sm font-semibold">{props.title}</p>
        {props.actions}
      </div>
      <div
        data-spoken-skip=""
        className="flex flex-col gap-1.5 text-ui-xs text-muted-foreground"
      >
        {props.children}
      </div>
    </div>
  );
}

function CardActions(props: StartTaskCardViewProps): ReactNode {
  const { state, pending, onStart, onDismiss, onOpenTask } = props;
  const spinner = pending ? (
    <AgentSpinningDots
      className={undefined}
      testId={undefined}
      variant="dots"
    />
  ) : null;
  const dismiss = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending || state.kind === "awaiting"}
      onClick={onDismiss}
    >
      Dismiss
    </Button>
  );
  const start = (label: string): ReactNode => (
    <Button
      type="button"
      size="sm"
      disabled={pending || state.kind === "awaiting"}
      onClick={onStart}
    >
      {label}
      {spinner}
    </Button>
  );
  switch (state.kind) {
    case "awaiting":
    case "waiting":
      return (
        <>
          {dismiss}
          {start("Start now")}
        </>
      );
    case "failed":
      return start("Try again");
    case "started":
      if (state.firstMessage === "taskGone") return null;
      return (
        <>
          {state.filed && state.failedLabels.length === 0
            ? null
            : start("Try again")}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOpenTask}
          >
            Open task
          </Button>
        </>
      );
    case "starting":
    case "dismissed":
      return null;
  }
}

function CardStatus(props: { readonly state: StartTaskCardState }): ReactNode {
  const { state } = props;
  switch (state.kind) {
    case "awaiting":
      return <p>Waiting for the reply to finish.</p>;
    case "starting":
      return <p>Starting: creating the worktree</p>;
    case "dismissed":
      return <p>Dismissed.</p>;
    case "waiting":
      return (
        <p className="text-warning-foreground">
          Not started: {waitingReasonText(state.reason)}
        </p>
      );
    case "failed":
      return (
        <p className="text-destructive">Could not start. {state.reason}</p>
      );
    case "started":
      return <Started state={state} />;
  }
}

function waitingReasonText(reason: StartTaskWaitingReason): string {
  switch (reason.kind) {
    case "app_closed":
      return "Traycer Dev was closed when the main chat asked for this.";
    case "disconnected":
      return `the connection to ${reason.computerLabel} dropped while the main chat was replying.`;
    case "reply_cut":
      return "the reply was stopped or cut off.";
    case "from_agent":
      return "the main chat asked for this after a task reported back, not after a message from you.";
    case "agent_joined":
      return "a task's report arrived during this reply.";
    case "not_from_person":
      return "this reply was not to a message from you.";
    case "switched_off":
      return "automatic start is off for this project.";
    case "hour_limit":
      return "this chat already started 6 tasks in the last hour.";
  }
}

function Started(props: {
  readonly state: Extract<StartTaskCardState, { readonly kind: "started" }>;
}): ReactNode {
  const { branches, labels, unknownLabels, failedLabels, filed } = props.state;
  const { firstMessage } = props.state;
  if (firstMessage === "taskGone") return <p>The task was deleted.</p>;
  return (
    <>
      {labels.length === 0 ? null : (
        <div className="flex flex-wrap gap-1">
          {labels.map((label) => (
            <Badge key={label} variant="outline">
              {label}
            </Badge>
          ))}
        </div>
      )}
      <p>
        Started.
        {branches.length === 0 ? null : (
          <>
            {" "}
            Own worktree on {branches.length === 1 ? "branch" : "branches"}{" "}
            <span className="font-mono break-all">{branches.join(", ")}</span>
          </>
        )}
      </p>
      {firstMessage === "withdrawn" ? (
        <p className="text-warning-foreground">
          The message was not sent. It is waiting in that task&apos;s composer.
        </p>
      ) : null}
      {unknownLabels.length === 0 ? null : (
        <p>Left out, no such label: {unknownLabels.join(", ")}.</p>
      )}
      {failedLabels.length === 0 ? null : (
        <p className="text-warning-foreground">
          Could not add the labels: {failedLabels.join(", ")}.
        </p>
      )}
      {filed ? null : (
        <p className="text-warning-foreground">
          Could not add it to the project.
        </p>
      )}
    </>
  );
}

function Brief(props: {
  readonly brief: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): ReactNode {
  return (
    <Collapsible open={props.open} onOpenChange={props.onOpenChange}>
      <CollapsibleTrigger
        variant="quiet"
        className="group/brief flex items-center"
      >
        Brief
        <ChevronRight
          aria-hidden
          className="size-3 group-data-[state=open]/brief:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="mt-1 break-words whitespace-pre-wrap text-foreground">
          {props.brief}
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}
