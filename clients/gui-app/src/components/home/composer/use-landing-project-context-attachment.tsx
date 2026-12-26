import type { ReactNode } from "react";
import { LandingProjectContextChip } from "@/components/home/composer/landing-project-context-chip";
import { useLandingDraftContextProject } from "@/stores/projects/landing-project-store";

/**
 * The attachment strip's project context chip, or `undefined` when the first
 * message will carry none, which leaves an otherwise empty strip hidden.
 */
export function useLandingProjectContextAttachment(
  draftId: string | null,
): ReactNode {
  const project = useLandingDraftContextProject(draftId);
  return project === null || draftId === null ? undefined : (
    <LandingProjectContextChip draftId={draftId} project={project} />
  );
}
