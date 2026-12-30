import { useSyncExternalStore, type ReactNode } from "react";
import {
  FailedIcon,
  NeedsYouDot,
  WorkingDots,
} from "@/components/layout/tabs/side-strip/task-list-row";
import {
  needsYouAsk,
  panelTimeLabel,
} from "@/components/task-bots/task-panel/task-thread-state";
import { sampledMinuteNow, subscribeMinuteClock } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import type {
  LastRequest,
  TaskRequests,
  TaskSummary,
} from "@/stores/task-bots/last-request-store";
import type { SessionState } from "./session-state";

/** Where the summary is drawn: its rail section, or the task's hover card. */
export type SummaryPlace = "section" | "card";

/** The rows' inset: rounded inside the section, edge to edge as the card's rows are. */
const ROW_CLASS: Readonly<Record<SummaryPlace, string>> = {
  section: "rounded-lg px-2 py-1.5",
  card: "px-3 py-1.5",
};

/** The goal reads as the headline, so it keeps the most lines. */
const GOAL_CLAMP: Readonly<Record<SummaryPlace, string>> = {
  section: "line-clamp-4",
  card: "line-clamp-3",
};

const STANDING_CLAMP: Readonly<Record<SummaryPlace, string>> = {
  section: "line-clamp-4",
  card: "line-clamp-2",
};

const REQUEST_CLAMP: Readonly<Record<SummaryPlace, string>> = {
  section: "line-clamp-3",
  card: "line-clamp-2",
};

/** The task's goal, from the best of what has one. */
function shownGoal(
  requests: Pick<TaskRequests, "startedWith" | "note">,
  summary: TaskSummary | null,
): string | null {
  return requests.note?.goal ?? summary?.goal ?? requests.startedWith;
}

/** The request's row: a sentence stands in only for the message it was written for. */
function requestText(
  request: LastRequest,
  summary: TaskSummary | null,
): string {
  return summary?.messageId === request.messageId
    ? summary.request
    : request.text;
}

/**
 * What a task is for, where it stands and the person's last request in it. The
 * goal and the standing are the task's note's. Without a goal there, the goal
 * is the one in `summary`, and without that the message the task was created
 * with. While the goal is also the last request, the request's row alone shows
 * it, under the goal's name. Otherwise that row reads the summary's sentence
 * when it was written for this request.
 */
export function RequestsSummaryView(props: {
  readonly requests: Pick<TaskRequests, "request" | "startedWith" | "note">;
  readonly summary: TaskSummary | null;
  readonly place: SummaryPlace;
  readonly onOpenRequest: (request: LastRequest) => void;
}): ReactNode {
  const { place, summary } = props;
  const { request, note } = props.requests;
  const goal = shownGoal(props.requests, summary);
  const standing = note?.standing ?? null;
  const requestIsGoal = request !== null && request.text === goal;
  const standingRow =
    standing === null ? null : (
      <TextRow
        testId="task-standing"
        label="Where it stands"
        text={standing}
        clamp={STANDING_CLAMP[place]}
        place={place}
      />
    );
  const requestRow =
    request === null ? null : (
      <RequestRow
        label={requestIsGoal ? "Goal" : "Your last request"}
        clamp={requestIsGoal ? GOAL_CLAMP[place] : REQUEST_CLAMP[place]}
        place={place}
        request={request}
        text={requestIsGoal ? request.text : requestText(request, summary)}
        onOpen={props.onOpenRequest}
      />
    );
  return (
    <div className="flex min-w-0 flex-col" data-testid="task-requests-summary">
      {goal === null || requestIsGoal ? (
        requestRow
      ) : (
        <TextRow
          testId="task-goal"
          label="Goal"
          text={goal}
          clamp={GOAL_CLAMP[place]}
          place={place}
        />
      )}
      {standingRow}
      {goal === null || requestIsGoal ? null : requestRow}
    </div>
  );
}

function TextRow(props: {
  readonly testId: "task-goal" | "task-standing";
  readonly label: "Goal" | "Where it stands";
  readonly text: string;
  readonly clamp: string;
  readonly place: SummaryPlace;
}): ReactNode {
  return (
    <div
      data-testid={props.testId}
      className={cn("flex min-w-0 flex-col gap-0.5", ROW_CLASS[props.place])}
    >
      <span className="text-ui-xs text-muted-foreground">{props.label}</span>
      <span
        className={cn("text-ui-sm break-words text-foreground", props.clamp)}
      >
        {props.text}
      </span>
    </div>
  );
}

/**
 * When a request was written. The row is woken only when these words change, so
 * a task screen that is hidden does no work as the clock ticks.
 */
function useRequestTimeLabel(at: number): string {
  const read = (): string => panelTimeLabel(at, sampledMinuteNow());
  return useSyncExternalStore(subscribeMinuteClock, read, read);
}

function RequestRow(props: {
  readonly label: "Goal" | "Your last request";
  readonly clamp: string;
  readonly place: SummaryPlace;
  readonly request: LastRequest;
  /** The request in the person's own words, or summed up. */
  readonly text: string;
  readonly onOpen: (request: LastRequest) => void;
}): ReactNode {
  const { request, text } = props;
  const timeLabel = useRequestTimeLabel(request.at);
  return (
    <button
      type="button"
      data-testid="task-last-request"
      className={cn(
        "flex w-full min-w-0 flex-col gap-0.5 text-start outline-none hover:bg-foreground/6 focus-visible:ring-3 focus-visible:ring-ring/50",
        ROW_CLASS[props.place],
      )}
      onClick={() => {
        props.onOpen(request);
      }}
    >
      <span className="flex w-full min-w-0 items-baseline justify-between gap-2 text-ui-xs text-muted-foreground">
        <span className="truncate">{props.label}</span>
        <span className="shrink-0 tabular-nums">{timeLabel}</span>
      </span>
      {text.length === 0 ? (
        <span className="text-ui-sm text-muted-foreground">
          Image or file, no text
        </span>
      ) : (
        <span
          className={cn("text-ui-sm break-words text-foreground", props.clamp)}
        >
          {text}
        </span>
      )}
    </button>
  );
}

/** The section: the requests over what the task is doing now. */
export function SessionSummarySection(props: {
  readonly children: ReactNode;
  /** `null` while there is no bot to read it from. */
  readonly state: SessionState | null;
}): ReactNode {
  return (
    <div className="flex min-w-0 flex-col px-2 pb-2">
      {props.children}
      {props.state === null ? null : <SessionStateLine state={props.state} />}
    </div>
  );
}

const RESTING_WORDS = { waiting: "Waiting", idle: "Idle" } as const;

function SessionStateLine(props: { readonly state: SessionState }): ReactNode {
  const { state } = props;
  return (
    <div
      data-testid="session-summary-state"
      className="flex min-w-0 items-center gap-1.5 px-2 py-1.5 text-ui-xs text-muted-foreground"
    >
      {state.kind === "needs-you" ? (
        <>
          <NeedsYouDot />
          <span className="min-w-0 break-words text-warning-foreground">
            {`Needs you: ${needsYouAsk(state.reason)}`}
          </span>
        </>
      ) : null}
      {state.kind === "failed" ? (
        <>
          <FailedIcon />
          Failed
        </>
      ) : null}
      {state.kind === "working" ? (
        <>
          <WorkingDots />
          Working
        </>
      ) : null}
      {state.kind === "waiting" || state.kind === "idle"
        ? RESTING_WORDS[state.kind]
        : null}
    </div>
  );
}
