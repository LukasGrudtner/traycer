import type { ReactNode } from "react";
import { FAILURE_TONE } from "@/components/notifications/notification-indicator-tones";
import {
  StatusGlyph,
  type StatusGlyphStatus,
} from "@/components/notifications/status-glyph";
import { formatMessageTime, useSampledNow } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import type { NeedsYouReason } from "@/stores/notifications/needs-you-items";
import type {
  LastRequest,
  TaskRequests,
  TaskSummary,
} from "@/stores/session-summary/last-request-store";
import type { SessionState } from "./session-state";

const SECTION_ROW_CLASS = "rounded-lg px-2 py-1.5";

/**
 * What the task is for and the person's last request in it, as summed up in
 * `summary`. Whatever has no summary shows the person's own message: the one
 * the task started with, left out when it is also the last request, and the
 * request itself.
 */
export function RequestsSummaryView(props: {
  readonly requests: Pick<TaskRequests, "request" | "startedWith">;
  readonly summary: TaskSummary | null;
  /** `null` in the task's hover card, which holds no controls. */
  readonly onOpenRequest: ((request: LastRequest) => void) | null;
}): ReactNode {
  const { onOpenRequest, summary } = props;
  const { request, startedWith } = props.requests;
  const inCard = onOpenRequest === null;
  const start = startedWith === request?.text ? null : startedWith;
  return (
    <div
      className={cn("flex min-w-0 flex-col", inCard && "gap-2")}
      data-testid="task-requests-summary"
    >
      {summary === null && start === null ? null : (
        <div
          data-testid={summary === null ? "task-started-with" : "task-goal"}
          className={cn(
            "flex min-w-0 flex-col gap-0.5",
            !inCard && SECTION_ROW_CLASS,
          )}
        >
          <span className="text-ui-xs text-muted-foreground">
            {summary === null ? "Started with" : "Task's goal"}
          </span>
          <span
            className={cn(
              "text-ui-sm break-words text-foreground",
              summary === null ? "line-clamp-2" : "line-clamp-4",
            )}
          >
            {summary?.goal ?? start}
          </span>
        </div>
      )}
      {request === null ? null : (
        <LastRequestRow
          request={request}
          text={
            summary?.messageId === request.messageId
              ? summary.request
              : request.text
          }
          onOpen={onOpenRequest}
        />
      )}
    </div>
  );
}

function LastRequestRow(props: {
  readonly request: LastRequest;
  readonly text: string;
  readonly onOpen: ((request: LastRequest) => void) | null;
}): ReactNode {
  const { request, text, onOpen } = props;
  const now = useSampledNow();
  const content = (
    <>
      <span className="flex w-full min-w-0 items-baseline justify-between gap-2 text-ui-xs text-muted-foreground">
        <span className="truncate">Your last request</span>
        <span className="shrink-0 tabular-nums">
          {formatMessageTime(request.at, now)}
        </span>
      </span>
      {text.length === 0 ? (
        <span className="text-ui-sm text-muted-foreground">
          Image or file, no text
        </span>
      ) : (
        <span
          className={cn(
            "text-ui-sm break-words text-foreground",
            onOpen === null ? "line-clamp-3" : "line-clamp-4",
          )}
        >
          {text}
        </span>
      )}
    </>
  );
  if (onOpen === null) {
    return (
      <div
        data-testid="task-last-request"
        className="flex min-w-0 flex-col gap-0.5"
      >
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid="task-last-request"
      className={cn(
        "flex w-full min-w-0 flex-col gap-0.5 text-start outline-none hover:bg-foreground/6 focus-visible:ring-3 focus-visible:ring-ring/50",
        SECTION_ROW_CLASS,
      )}
      onClick={() => {
        onOpen(request);
      }}
    >
      {content}
    </button>
  );
}

/** The section: the requests over what the task is doing now. */
export function SessionSummarySection(props: {
  readonly children: ReactNode;
  /** `null` while there is no agent to read it from. */
  readonly state: SessionState | null;
}): ReactNode {
  return (
    <div className="flex min-w-0 flex-col px-2 pb-2">
      {props.children}
      {props.state === null ? null : <SessionStateLine state={props.state} />}
    </div>
  );
}

const NEEDS_YOU_ASK: Readonly<Record<NeedsYouReason, string>> = {
  approval: "approve an action",
  reply: "a question",
};

const STATE_WORDS = {
  failed: "Failed",
  working: "Working",
  waiting: "Waiting",
  idle: "Idle",
} as const;

const STATE_GLYPHS: Readonly<
  Record<keyof typeof STATE_WORDS, StatusGlyphStatus | null>
> = {
  failed: FAILURE_TONE,
  working: "running",
  waiting: "background",
  idle: null,
};

function SessionStateLine(props: { readonly state: SessionState }): ReactNode {
  const { state } = props;
  return (
    <div
      data-testid="session-summary-state"
      className="flex min-w-0 items-center gap-1.5 px-2 py-1.5 text-ui-xs text-muted-foreground"
    >
      {state.kind === "needs-you" ? (
        <>
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
          <span className="min-w-0 break-words text-warning-foreground">
            {`Needs you: ${NEEDS_YOU_ASK[state.reason]}`}
          </span>
        </>
      ) : (
        <>
          <StateGlyph status={STATE_GLYPHS[state.kind]} />
          <span>{STATE_WORDS[state.kind]}</span>
        </>
      )}
    </div>
  );
}

function StateGlyph(props: {
  readonly status: StatusGlyphStatus | null;
}): ReactNode {
  return props.status === null ? null : (
    <StatusGlyph
      status={props.status}
      className="size-3.5"
      testId={undefined}
      label={null}
    />
  );
}
