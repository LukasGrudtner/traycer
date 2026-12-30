/**
 * The one consumer of a project surface's New task request, over the real
 * new-task action, draft store and project stores. The navigation is stood in
 * for by a mock that answers the new-draft intent by minting the draft, and can
 * be held until the test runs it.
 */
import { StrictMode } from "react";
import type { UseNavigateResult } from "@tanstack/react-router";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectNewTaskHost } from "@/components/projects/project-new-task-host";
import { markOpenedDraftAsNewTask } from "@/components/task-bots/intro-drafts";
import {
  __resetNewTaskActionsForTesting,
  registerNewTaskTarget,
  startNewTask,
} from "@/components/task-bots/new-conversation-actions";
import { landingDocument } from "@/lib/drafts/__tests__/draft-listing-test-support";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { ProjectFolder } from "@/lib/projects/project-model";
import { useAuthStore } from "@/stores/auth/auth-store";
import { draftRuntimeRegistry } from "@/stores/home/draft-runtime-registry";
import {
  applyLandingHostDelete,
  applyLandingHostDocument,
  landingDraftProjectBinding,
  useLandingDraftStore,
  type LandingDraftTab,
} from "@/stores/home/landing-draft-store";
import {
  setLandingDraftProject,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const world = vi.hoisted(() => ({
  queued: false,
  pending: null as (() => void) | null,
}));

vi.mock("@/lib/composer/composer-host-snapshot", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readComposerHostIdSnapshot: () => "host-a",
}));
vi.mock("@/lib/tab-navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  navigateToTabIntent: (
    _navigate: unknown,
    intent: { readonly kind: string },
  ) => {
    if (intent.kind !== "new-draft") return;
    const run = (): void => {
      useLandingDraftStore.getState().createDraft(null);
    };
    if (world.queued) world.pending = run;
    else run();
  },
}));

const navigate: UseNavigateResult<string> = vi.fn();

function folder(
  hostId: string,
  workspacePath: string,
  name: string,
): ProjectFolder {
  return { hostId, workspacePath, name, repo: null };
}

function drafts(): ReadonlyArray<LandingDraftTab> {
  return useLandingDraftStore.getState().drafts;
}

function onlyDraft(): LandingDraftTab {
  const all = drafts();
  if (all.length !== 1) throw new Error("expected one draft");
  return all[0];
}

function boundProjectId(draftId: string): string | null | undefined {
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
    ?.projectId;
}

function requestNewTask(projectId: string): void {
  act(() => {
    useProjectSurfaceStore.getState().requestNewTask(projectId, "request-1");
  });
}

function resetStores(): void {
  useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
  useLandingProjectStore.setState({ filingByEpicId: {} });
  useProjectSurfaceStore.setState({ newTaskRequest: null });
  useProjectsStore.setState({ projects: [] });
  draftRuntimeRegistry.resetForTesting();
  __resetNewTaskActionsForTesting();
  window.localStorage.clear();
}

beforeEach(() => {
  world.queued = false;
  world.pending = null;
  resetStores();
  useAuthStore
    .getState()
    .setSignedIn(
      { userId: "user-1", userName: "U", email: "u@example.com" },
      { userId: "user-1", username: "U" },
      [],
    );
  useProjectsStore.setState({
    projects: [
      projectFixture({
        folders: [
          folder("host-a", "/work/web", "web"),
          folder("host-b", "/srv/elsewhere", "elsewhere"),
          folder("host-a", "/work/api", "api"),
        ],
      }),
      projectFixture({
        id: "project-remote",
        folders: [folder("host-b", "/srv/elsewhere", "elsewhere")],
      }),
    ],
  });
  registerNewTaskTarget({ navigate });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().setSignedOut();
  resetStores();
});

describe("ProjectNewTaskHost", () => {
  it("opens one new task with the folders of this computer, bound to the project, and clears the request", () => {
    render(
      <StrictMode>
        <ProjectNewTaskHost />
      </StrictMode>,
    );

    requestNewTask("project-a");

    const draft = onlyDraft();
    expect(draft.workspace.folders).toEqual(["/work/web", "/work/api"]);
    expect(draft.workspace.primaryPath).toBe("/work/web");
    expect(boundProjectId(draft.id)).toBe("project-a");
    expect(useProjectSurfaceStore.getState().newTaskRequest).toBeNull();
  });

  it("waits for a draft the navigation creates later", () => {
    world.queued = true;
    render(<ProjectNewTaskHost />);
    requestNewTask("project-a");
    expect(useProjectSurfaceStore.getState().newTaskRequest).toBeNull();
    expect(drafts()).toEqual([]);

    act(() => {
      world.pending?.();
    });

    const draft = onlyDraft();
    expect(draft.workspace.folders).toEqual(["/work/web", "/work/api"]);
    expect(boundProjectId(draft.id)).toBe("project-a");
  });

  it.each([
    {
      projectId: "project-a",
      folders: ["/work/web", "/work/api"],
      project: "with folders on this computer",
    },
    {
      projectId: "project-remote",
      folders: ["/work/old"],
      project: "with folders only on another computer",
    },
  ])(
    "reuses the untouched new task for a project $project",
    ({ projectId, folders }) => {
      const id = useLandingDraftStore.getState().createDraft(null);
      markOpenedDraftAsNewTask(id);
      useLandingDraftStore.getState().addDraftResolvedFolders(id, [
        {
          hostId: "host-a",
          path: "/work/old",
          name: "old",
          repoIdentifier: null,
        },
      ]);
      render(<ProjectNewTaskHost />);

      requestNewTask(projectId);

      const draft = onlyDraft();
      expect(draft.id).toBe(id);
      expect(draft.workspace.folders).toEqual(folders);
      expect(boundProjectId(id)).toBe(projectId);
    },
  );

  it("takes the reused untouched new task out of its project on a plain New task", () => {
    const id = useLandingDraftStore.getState().createDraft(null);
    markOpenedDraftAsNewTask(id);
    setLandingDraftProject(id, "project-a");

    startNewTask({ replace: false });

    expect(onlyDraft().id).toBe(id);
    expect(onlyDraft().projectBinding).toBeUndefined();
  });

  it("keeps the binding on the draft that supersedes it", () => {
    render(<ProjectNewTaskHost />);
    requestNewTask("project-a");
    const sourceId = onlyDraft().id;

    act(() => {
      useLandingDraftStore.getState().forkDraft(sourceId, "forked-draft");
    });

    expect(boundProjectId("forked-draft")).toBe("project-a");
  });

  it("keeps the binding on the row a host re-mints over it", () => {
    const sourceId = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(sourceId, "project-a");
    const document = {
      ...landingDocument("reminted-draft", 2, "Replacement draft"),
      supersedes: sourceId,
    };

    act(() => {
      applyLandingHostDocument(document, document.portable.content);
    });

    expect(boundProjectId("reminted-draft")).toBe("project-a");
  });

  it("keeps the binding on a re-mint that arrives after its ancestor's delete", () => {
    const sourceId = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(sourceId, "project-a");
    const document = {
      ...landingDocument("reminted-after-delete", 2, "Replacement draft"),
      supersedes: sourceId,
    };

    act(() => {
      applyLandingHostDelete(sourceId);
    });
    expect(drafts()).toEqual([]);
    act(() => {
      applyLandingHostDocument(document, document.portable.content);
    });

    expect(boundProjectId("reminted-after-delete")).toBe("project-a");
  });

  // An older empty new task whose editor still has a write on its way.
  it("does not bind an older new task that has work in flight", () => {
    const busyId = useLandingDraftStore.getState().createDraft(null);
    markOpenedDraftAsNewTask(busyId);
    const runtime = draftRuntimeRegistry.attach(busyId);
    if (runtime === null) throw new Error("expected a runtime");
    const finishWork = runtime.beginWork();
    render(<ProjectNewTaskHost />);

    requestNewTask("project-a");

    const fresh = drafts().filter((draft) => draft.id !== busyId);
    expect(fresh).toHaveLength(1);
    expect(boundProjectId(fresh[0].id)).toBe("project-a");
    expect(boundProjectId(busyId)).toBeUndefined();
    finishWork();
  });

  it.each([
    {
      change: "deleted",
      apply: (): void => {
        useProjectsStore.setState((state) => ({
          projects: state.projects.filter(
            (project) => project.id !== "project-a",
          ),
        }));
      },
    },
    {
      change: "archived",
      apply: (): void => {
        useProjectsStore.setState((state) => ({
          projects: state.projects.map((project) =>
            project.id === "project-a"
              ? { ...project, archived: true }
              : project,
          ),
        }));
      },
    },
  ])("takes a $change project off the drafts that are for it", ({ apply }) => {
    const bound = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(bound, "project-a");
    const other = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(other, "project-remote");
    render(<ProjectNewTaskHost />);

    act(() => {
      apply();
    });

    expect(boundProjectId(bound)).toBeUndefined();
    expect(boundProjectId(other)).toBe("project-remote");
  });

  it("reads a malformed stored binding as no project", () => {
    const id = useLandingDraftStore.getState().createDraft(null);
    const { merge } = useLandingDraftStore.persist.getOptions();
    if (merge === undefined) throw new Error("expected a merge");

    const restored = merge(
      {
        drafts: [{ ...onlyDraft(), projectBinding: { projectId: 7 } }],
      },
      useLandingDraftStore.getState(),
    );

    expect(restored.drafts.map((draft) => draft.id)).toEqual([id]);
    expect(restored.drafts[0].projectBinding).toBeUndefined();
  });
});
