import { useContext, useMemo, type ReactNode } from "react";
import { useCanvasHostId } from "@/components/epic-canvas/hooks/use-canvas-host-id";
import { ChatIndicatorHostScopes } from "@/components/notifications/chat-indicator-host-scopes";
import { NotificationIndicatorsContext } from "@/components/notifications/notification-indicator-context";
import { useAccountActivityCoverage } from "@/hooks/agent/use-account-activity-coverage";
import { useEpicSessionHostId } from "@/hooks/epic/use-epic-session-host-id";
import { agentActivityTiers } from "@/lib/agent-activity";
import {
  useEpicNodeHostIds,
  useRegisteredEpicLiveAgentIds,
} from "@/lib/epic-selectors";
import { UNKNOWN_HOST_PLACEHOLDER } from "@/lib/host/constants";
import { chatIndicatorHostScopes } from "@/lib/notifications/chat-indicator-scopes";
import { useEpicAgentActivity } from "@/stores/agent-activity-store";
import { useAppLocalNotificationsStore } from "@/stores/notifications/app-local-notifications-store";
import { selectNotificationIndicatorState } from "@/stores/notifications/notification-indicator-state";
import { sessionStateOf, type SessionState } from "./session-state";
import { SessionSummarySection } from "./session-summary-view";
import { TaskRequestsSummary } from "./task-requests-summary";
import { TaskWorkspaceSummary } from "./task-workspace-summary";

/** The Session summary panel's body, given what the task is doing. */
export function SessionSummaryPanel(props: {
  readonly epicId: string;
  /** `null` while the task's agents are not known. */
  readonly state: SessionState | null;
  readonly beforeOpen: (() => void) | null;
}): ReactNode {
  const hostId = useCanvasHostId();
  return (
    <SessionSummarySection state={props.state}>
      <TaskRequestsSummary
        taskId={props.epicId}
        hostId={hostId}
        beforeOpen={props.beforeOpen}
        whenUnknown={
          <p className="px-2 py-1.5 text-ui-xs text-muted-foreground">
            Your requests will show here.
          </p>
        }
      />
      <div className="px-2 py-1.5 empty:hidden">
        <TaskWorkspaceSummary epicId={props.epicId} hostId={hostId} />
      </div>
    </SessionSummarySection>
  );
}

const NO_AGENT_IDS: ReadonlyArray<string> = [];

/**
 * The panel for an open task, on desktop and in the phone's switcher sheet:
 * its state is read from the task's agents, each on the computer it runs on.
 */
export function LiveSessionSummaryPanel(props: {
  readonly epicId: string;
  readonly beforeOpen: (() => void) | null;
}): ReactNode {
  const { epicId } = props;
  const liveAgentIds = useRegisteredEpicLiveAgentIds(epicId);
  const agentIds = useMemo(
    () => (liveAgentIds === null ? NO_AGENT_IDS : [...liveAgentIds].sort()),
    [liveAgentIds],
  );
  const sessionHostId = useEpicSessionHostId();
  const agentHostIds = useEpicNodeHostIds(agentIds);
  const scopes = useMemo(
    () =>
      chatIndicatorHostScopes(
        agentIds.map((chatId, index) => ({
          chatId,
          hostId:
            agentHostIds[index] ?? sessionHostId ?? UNKNOWN_HOST_PLACEHOLDER,
        })),
      ),
    [agentIds, agentHostIds, sessionHostId],
  );
  const chatEpicIds = useMemo(
    () => Object.fromEntries(agentIds.map((chatId) => [chatId, epicId])),
    [agentIds, epicId],
  );
  return (
    <ChatIndicatorHostScopes scopes={scopes} chatEpicIds={chatEpicIds}>
      <AgentsSessionSummary {...props} agentIds={agentIds} />
    </ChatIndicatorHostScopes>
  );
}

function AgentsSessionSummary(props: {
  readonly epicId: string;
  readonly agentIds: ReadonlyArray<string>;
  readonly beforeOpen: (() => void) | null;
}): ReactNode {
  const { epicId, agentIds } = props;
  const indicators = useContext(NotificationIndicatorsContext);
  const localRows = useAppLocalNotificationsStore((state) => state.byId);
  const tiers = agentActivityTiers(useEpicAgentActivity(epicId));
  const coverage = useAccountActivityCoverage();
  const state = useMemo(
    () =>
      sessionStateOf(
        agentIds.map((chatId) => ({
          indicator: selectNotificationIndicatorState(
            { byId: localRows },
            { epicId, chatId },
            null,
            indicators,
          ),
          tier: tiers.get(chatId),
        })),
        coverage,
      ),
    [agentIds, epicId, localRows, indicators, tiers, coverage],
  );
  return (
    <SessionSummaryPanel
      epicId={epicId}
      state={state}
      beforeOpen={props.beforeOpen}
    />
  );
}
