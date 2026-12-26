import { useEffect } from "react";
import { useNavigate, type UseNavigateResult } from "@tanstack/react-router";
import { v4 as uuidv4 } from "uuid";
import { openNewEpicIntent } from "@/lib/commands/actions/new-epic";
import { isMobileApp } from "@/lib/mobile-app";
import { navigateToTabIntent } from "@/lib/tab-navigation";
import { draftTabIntent } from "@/lib/tab-navigation/intents";
import { isEmptyLandingDraftContent } from "@/lib/composer/landing-draft-empty";
import {
  landingDraftProjectBinding,
  newestLandingDraftId,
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
    const opened = openEmptyDraft(navigate);
    if (opened !== null) setUpProjectDraft(opened, request.projectId);
  }, [navigate, request]);
  return null;
}

/**
 * Opens a new task with nothing written in it, or `null` when none opened. A
 * message the person has started is never made part of the project.
 */
function openEmptyDraft(navigate: UseNavigateResult<string>): string | null {
  const store = useLandingDraftStore.getState();
  // The phone has one composer, which the New Task button lands on again.
  const reused = isMobileApp() ? newestLandingDraftId() : null;
  if (reused !== null && !holdsNothing(reused)) {
    // Its message stays in a draft of its own, listed in Drafts.
    const fresh = store.createDraftWithId(uuidv4(), null);
    navigateToTabIntent(navigate, draftTabIntent(fresh), undefined);
    return fresh;
  }
  // The New Task button's own path; it creates the draft as it activates.
  navigateToTabIntent(navigate, openNewEpicIntent(), undefined);
  const opened = useLandingDraftStore.getState().activeDraftId;
  // A draft that was already there, other than the phone's, means none opened.
  const wasThere = store.drafts.some((draft) => draft.id === opened);
  return wasThere && opened !== reused ? null : opened;
}

function holdsNothing(draftId: string): boolean {
  const draft = useLandingDraftStore
    .getState()
    .drafts.find((entry) => entry.id === draftId);
  return draft !== undefined && isEmptyLandingDraftContent(draft.content);
}

/** Binds the draft to the project and selects the project's folders. */
function setUpProjectDraft(draftId: string, projectId: string): void {
  // A reused draft takes the defaults as the project has them now.
  if (
    landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
      ?.projectId === projectId
  ) {
    reapplyLandingDraftDefaults(draftId);
  } else {
    setLandingDraftProject(draftId, projectId);
  }
  const project = selectProject(useProjectsStore.getState(), projectId);
  if (project !== null) selectProjectFolders(draftId, project);
}
