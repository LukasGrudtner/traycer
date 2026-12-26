import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { openNewEpicIntent } from "@/lib/commands/actions/new-epic";
import { isMobileApp } from "@/lib/mobile-app";
import { navigateToTabIntent } from "@/lib/tab-navigation";
import { isEmptyLandingDraftContent } from "@/lib/composer/landing-draft-empty";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import {
  reapplyLandingDraftDefaults,
  releaseGoneDraftProjects,
  selectProjectFolders,
  setLandingDraftProject,
} from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * Opens the new task a project surface asked for, bound to that project, and
 * takes a deleted or archived project off the drafts that are for it.
 */
export function ProjectNewTaskHost(): null {
  const navigate = useNavigate();
  const request = useProjectSurfaceStore((state) => state.newTaskRequest);
  useEffect(() => {
    releaseGoneDraftProjects(useProjectsStore.getState().projects);
    return useProjectsStore.subscribe((state) => {
      releaseGoneDraftProjects(state.projects);
    });
  }, []);
  useEffect(() => {
    if (request === null) return;
    const surface = useProjectSurfaceStore.getState();
    // Already taken, when this effect runs a second time for one request.
    if (surface.newTaskRequest?.requestId !== request.requestId) return;
    surface.clearNewTaskRequest(request.requestId);
    const before = useLandingDraftStore.getState().drafts;
    // The New Task button's own path; it creates the draft as it activates.
    navigateToTabIntent(navigate, openNewEpicIntent(), undefined);
    const opened = useLandingDraftStore.getState().activeDraftId;
    // Only the phone's one composer is reused; elsewhere a draft that was
    // already there means nothing opened.
    if (
      opened === null ||
      (!isMobileApp() && before.some((draft) => draft.id === opened))
    ) {
      return;
    }
    setUpProjectDraft(opened, request.projectId);
  }, [navigate, request]);
  return null;
}

/** Binds the draft to the project and, while untouched, to its folders. */
function setUpProjectDraft(draftId: string, projectId: string): void {
  const state = useLandingDraftStore.getState();
  // A reused draft takes the defaults as the project has them now.
  if (landingDraftProjectBinding(state, draftId)?.projectId === projectId) {
    reapplyLandingDraftDefaults(draftId);
  } else {
    setLandingDraftProject(draftId, projectId);
  }
  const project = selectProject(useProjectsStore.getState(), projectId);
  const draft = state.drafts.find((entry) => entry.id === draftId);
  if (
    project !== null &&
    draft !== undefined &&
    isEmptyLandingDraftContent(draft.content)
  ) {
    selectProjectFolders(draftId, project);
  }
}
