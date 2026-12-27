import { useEffect, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAccountActivityCoverage } from "@/hooks/agent/use-account-activity-coverage";
import { useEpicGetTaskContexts } from "@/hooks/epic/use-epic-get-task-contexts-query";
import {
  getEpicAgentActivity,
  useAgentActivityStore,
} from "@/stores/agent-activity-store";
import {
  authorizesCloudCapability,
  useAuthStore,
} from "@/stores/auth/auth-store";
import {
  noteTaskActivity,
  noteTaskRuns,
} from "@/stores/layout/task-activity-times-store";
import { sideTabLiveAgentsOf } from "./side-tab-live-agents";
import type { StripSectionGroup } from "./strip-sections";

/**
 * Records when the strip's tasks were last active: the time the account has for
 * each, which All tasks sorts by, and the moment one is seen to start or stop
 * here, which the account learns later. A run seen to start keeps that time
 * until the task stops.
 */
export function useRecordTaskActivity(
  sections: ReadonlyArray<StripSectionGroup>,
): void {
  // Sorted and joined, so moving a tab neither asks nor compares again.
  const idsKey = [...new Set(epicIdsOf(sections))].sort().join("\n");
  const epicIds = useMemo(
    () => (idsKey === "" ? [] : idsKey.split("\n")),
    [idsKey],
  );
  useRecordAccountTimes(epicIds);
  useRecordRunEdges(epicIds);
}

function epicIdsOf(
  sections: ReadonlyArray<StripSectionGroup>,
): ReadonlyArray<string> {
  return sections.flatMap((group) =>
    group.entries.flatMap((entry) =>
      entry.kind === "tabs"
        ? entry.members.flatMap(({ tab }) =>
            tab.kind === "epic" ? [tab.epicId] : [],
          )
        : [],
    ),
  );
}

function useRecordAccountTimes(epicIds: ReadonlyArray<string>): void {
  const userId = useAuthStore((state) => state.contextMetadata?.userId ?? null);
  const enabled = useAuthStore((state) =>
    authorizesCloudCapability(state.status),
  );
  const { tasksById } = useEpicGetTaskContexts(epicIds, userId, { enabled });
  useEffect(() => {
    noteTaskActivity(
      [...tasksById].map(([epicId, task]) => [
        epicId,
        Math.max(task.recentAt ?? 0, task.epic?.light?.updatedAt ?? 0),
      ]),
    );
  }, [tasksById]);
}

function useRecordRunEdges(epicIds: ReadonlyArray<string>): void {
  // While a machine has not answered, a task that seems to start or stop may
  // only have come into view.
  const known = useAccountActivityCoverage() !== "indeterminate";
  const runs = useAgentActivityStore(useShallow(() => epicIds.map(runStateOf)));
  const seen = useRef<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    const before = seen.current;
    const now = new Map(epicIds.map((id, index) => [id, runs[index]]));
    seen.current = known ? now : null;
    if (!known) return;
    const at = Date.now();
    noteTaskRuns(
      [...now].flatMap(
        ([id, run]): ReadonlyArray<readonly [string, number | null]> => {
          if (run === "none") return [[id, null]];
          return before?.get(id) === "none" ? [[id, at]] : [];
        },
      ),
    );
    if (before === null) return;
    noteTaskActivity(
      [...now].flatMap(([id, run]) => {
        const was = before.get(id);
        return was === undefined || was === run ? [] : [[id, at] as const];
      }),
    );
  }, [epicIds, runs, known]);
}

/** A turn is its own state: one can start over a job left running for days. */
function runStateOf(epicId: string): "turn" | "background" | "none" {
  const agents = sideTabLiveAgentsOf(
    getEpicAgentActivity(epicId),
    "indeterminate",
  );
  if (agents.turn > 0) return "turn";
  return agents.background > 0 ? "background" : "none";
}
