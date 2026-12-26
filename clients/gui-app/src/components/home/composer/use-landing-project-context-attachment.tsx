import type { ReactNode } from "react";
import { ProjectContextChip } from "@/components/projects/project-context-chip";
import {
  leaveOutLandingDraftContext,
  useLandingDraftContextProject,
} from "@/stores/projects/landing-project-store";

/**
 * The attachment strip's project context chip, or `null` when the first
 * message will carry none.
 */
export function useLandingProjectContextAttachment(
  draftId: string | null,
): ReactNode {
  const project = useLandingDraftContextProject(draftId);
  return project === null || draftId === null ? null : (
    <ProjectContextChip
      project={project}
      onLeaveOut={() => leaveOutLandingDraftContext(draftId)}
    />
  );
}
