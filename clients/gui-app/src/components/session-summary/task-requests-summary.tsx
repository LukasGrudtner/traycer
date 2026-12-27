import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { openChatSearchResult } from "@/lib/chat-search/open-chat-search-result";
import {
  type TaskRequests,
  useTaskRequests,
} from "@/stores/session-summary/last-request-store";
import { RequestsSummaryView } from "./session-summary-view";

interface TaskRequestsSummaryProps {
  readonly taskId: string;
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
  if (requests === null) return props.whenUnknown;
  return <KnownRequests {...props} requests={requests} />;
}

/** The same two messages to read in a task's hover card; nothing while none is known. */
export function TaskCardRequests(props: {
  readonly taskId: string;
}): ReactNode {
  const requests = useTaskRequests(props.taskId);
  if (requests === null) return null;
  return <RequestsSummaryView requests={requests} onOpenRequest={null} />;
}

function KnownRequests(
  props: TaskRequestsSummaryProps & { readonly requests: TaskRequests },
): ReactNode {
  const { taskId, hostId, beforeOpen } = props;
  const navigate = useNavigate();
  return (
    <RequestsSummaryView
      requests={props.requests}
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
