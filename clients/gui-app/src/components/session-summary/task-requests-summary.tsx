import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { openChatSearchResult } from "@/lib/chat-search/open-chat-search-result";
import { useSettingsStore } from "@/stores/settings/settings-store";
import {
  type TaskRequests,
  useTaskRequests,
} from "@/stores/task-bots/last-request-store";
import { RequestsSummaryView, type SummaryPlace } from "./session-summary-view";

interface TaskRequestsSummaryProps {
  readonly taskId: string;
  readonly place: SummaryPlace;
  /** The computer the surface is served by. */
  readonly hostId: string | null;
  /** Runs before the request's chat opens, where the surface has a step of its own. */
  readonly beforeOpen: (() => void) | null;
  readonly whenUnknown: ReactNode;
}

/**
 * What this device knows of the person's requests in a task, or `whenUnknown`
 * while it knows nothing. A request opens its chat at that message.
 */
export function TaskRequestsSummary(
  props: TaskRequestsSummaryProps,
): ReactNode {
  const requests = useTaskRequests(props.taskId);
  if (
    requests === null ||
    (requests.request === null &&
      requests.startedWith === null &&
      requests.note === null)
  )
    return props.whenUnknown;
  return <KnownRequests {...props} requests={requests} />;
}

function KnownRequests(
  props: TaskRequestsSummaryProps & { readonly requests: TaskRequests },
): ReactNode {
  const { taskId, hostId, beforeOpen } = props;
  const navigate = useNavigate();
  // Off, a summary written earlier is not shown either.
  const summariesEnabled = useSettingsStore(
    (state) => state.sessionSummariesEnabled,
  );
  return (
    <RequestsSummaryView
      requests={props.requests}
      summary={summariesEnabled ? props.requests.summary : null}
      place={props.place}
      onOpenRequest={(request) => {
        beforeOpen?.();
        openChatSearchResult(
          navigate,
          {
            hostId: request.hostId,
            epicId: taskId,
            chatId: request.chatId,
            messageId: request.messageId,
          },
          { effectiveHostId: hostId, now: Date.now() },
        );
      }}
    />
  );
}
