import { useEffect } from "react";
import { isRealEpicTitle } from "@/lib/display-title";
import { useProjectsStore } from "@/stores/projects/projects-store";

/**
 * A project keeps each task's title for when the task cannot be read: a row
 * that has a real title, not a placeholder, brings the stored one up to date.
 */
export function useKeepFiledTaskTitle(taskId: string, title: string): void {
  useEffect(() => {
    if (!isRealEpicTitle(title)) return;
    useProjectsStore
      .getState()
      .renameFiledTask({ taskId, title, now: Date.now() });
  }, [taskId, title]);
}
