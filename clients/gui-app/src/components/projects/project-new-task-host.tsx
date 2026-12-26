import { useEffect } from "react";
import { reusableNewTask } from "@/components/task-bots/intro-drafts";
import { startNewTask } from "@/components/task-bots/new-conversation-actions";
import {
  isOpenLandingDraft,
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

/** How long a new draft may take to appear before the request is dropped. */
const DRAFT_WAIT_MS = 5_000;

/**
 * Opens the new task a project surface asked for, bound to that project, and
 * takes a deleted or archived project off the drafts that are for it.
 */
export function ProjectNewTaskHost(): null {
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
    openProjectDraft(request.projectId);
  }, [request]);
  return null;
}

function openProjectDraft(projectId: string): void {
  startNewTask({ replace: false });
  const opened = openedNewTaskDraftId();
  if (opened !== null) {
    setUpProjectDraft(opened, projectId);
    return;
  }
  // The draft is created when the navigation commits, which may be later.
  let unsubscribe: () => void = () => undefined;
  const timer = window.setTimeout(() => {
    unsubscribe();
  }, DRAFT_WAIT_MS);
  unsubscribe = useLandingDraftStore.subscribe(() => {
    const later = openedNewTaskDraftId();
    if (later === null) return;
    // Stops before it writes: the setup is itself a change of the drafts.
    unsubscribe();
    window.clearTimeout(timer);
    setUpProjectDraft(later, projectId);
  });
}

/** The new task draft a New task press opens, once it is the active one. */
function openedNewTaskDraftId(): string | null {
  const { drafts, activeDraftId } = useLandingDraftStore.getState();
  const draft = drafts.find((entry) => entry.id === activeDraftId);
  if (
    draft === undefined ||
    draft.intro === undefined ||
    !isOpenLandingDraft(draft)
  )
    return null;
  return reusableNewTask(draft) ? draft.id : null;
}

/**
 * Binds the draft to the project and selects the project's folders, also over
 * the ones a reused untouched new task had.
 */
function setUpProjectDraft(draftId: string, projectId: string): void {
  const bound = landingDraftProjectBinding(
    useLandingDraftStore.getState(),
    draftId,
  );
  // A reused draft takes the defaults as the project has them now.
  if (bound?.projectId === projectId) {
    reapplyLandingDraftDefaults(draftId, projectId);
  } else {
    setLandingDraftProject(draftId, projectId);
  }
  const project = selectProject(useProjectsStore.getState(), projectId);
  if (project !== null) selectProjectFolders(draftId, project);
}
