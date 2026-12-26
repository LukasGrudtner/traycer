import type { ReactNode } from "react";
import {
  FailedMark,
  NeedsYouDot,
  WorkingDots,
} from "@/components/layout/tabs/side-strip/task-list-row";
import {
  needsYouAsk,
  panelTimeLabel,
} from "@/components/task-bots/task-panel/task-thread-state";
import { useSampledNow } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import type {
  LastRequest,
  TaskRequests,
} from "@/stores/task-bots/last-request-store";
import type { SessionState } from "./session-state";

/** Where the summary is drawn: its rail section, or the task's hover card. */
export type SummaryPlace = "section" | "card";

/** The rows' inset: rounded inside the section, edge to edge as the card's rows are. */
const ROW_CLASS: Readonly<Record<SummaryPlace, string>> = {
  section: "rounded-lg px-2 py-1.5",
  card: "px-3 py-1.5",
};

/**
 * The person's last request in a task and the message the task started with,
 * in their own words. The start is left out when it is also the last request.
 */
export function RequestsSummaryView(props: {
  readonly requests: Pick<TaskRequests, "request" | "startedWith">;
  readonly place: SummaryPlace;
  readonly onOpenRequest: (request: LastRequest) => void;
}): ReactNode {
  const { place } = props;
  const { request, startedWith } = props.requests;
  return (
    <div className="flex min-w-0 flex-col" data-testid="task-requests-summary">
      {request === null ? null : (
        <LastRequestRow
          place={place}
          request={request}
          onOpen={props.onOpenRequest}
        />
      )}
      {startedWith === null || startedWith === request?.text ? null : (
        <div
          data-testid="task-started-with"
          className={cn("flex min-w-0 flex-col gap-0.5", ROW_CLASS[place])}
        >
          <span className="text-ui-xs text-muted-foreground">Started with</span>
          <span className="line-clamp-2 text-ui-sm break-words text-foreground">
            {startedWith}
          </span>
        </div>
      )}
    </div>
  );
}

function LastRequestRow(props: {
  readonly place: SummaryPlace;
  readonly request: LastRequest;
  readonly onOpen: (request: LastRequest) => void;
}): ReactNode {
  const { request } = props;
  const now = useSampledNow();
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
        <span className="truncate">Your last request</span>
        <span className="shrink-0 tabular-nums">
          {panelTimeLabel(request.at, now)}
        </span>
      </span>
      {request.text.length === 0 ? (
        <span className="text-ui-sm text-muted-foreground">
          Image or file, no text
        </span>
      ) : (
        <span
          className={cn(
            "text-ui-sm break-words text-foreground",
            props.place === "card" ? "line-clamp-3" : "line-clamp-4",
          )}
        >
          {request.text}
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
        <FailedMark glyph={false} glyphTestId="session-summary-failed" />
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
