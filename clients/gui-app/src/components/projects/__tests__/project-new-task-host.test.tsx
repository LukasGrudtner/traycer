/**
 * The one consumer of a project surface's New task request, over the real
 * New Task intent and tab navigation, the draft store and the project stores.
 * Only the router's navigate is a mock.
 */
import { StrictMode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectNewTaskHost } from "@/components/projects/project-new-task-host";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { ProjectFolder } from "@/lib/projects/project-model";
import { setMobileApp } from "@/lib/mobile-app";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";
import { draftRuntimeRegistry } from "@/stores/home/draft-runtime-registry";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
  type LandingDraftTab,
} from "@/stores/home/landing-draft-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useTabsStore } from "@/stores/tabs/store";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/lib/composer/composer-host-snapshot", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readComposerHostIdSnapshot: () => "host-a",
}));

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

function boundProjectId(draftId: string): string | undefined {
  return (
    landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
      ?.projectId ?? undefined
  );
}

function requestNewTask(projectId: string): void {
  act(() => {
    useProjectSurfaceStore.getState().requestNewTask(projectId, "request-1");
  });
}

function resetStores(): void {
  __resetTabNavigationControllerForTesting();
  draftRuntimeRegistry.resetForTesting();
  useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
  useTabsStore.setState(useTabsStore.getInitialState(), true);
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ newTaskRequest: null });
  window.localStorage.clear();
}

beforeEach(() => {
  resetStores();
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
});

afterEach(() => {
  cleanup();
  setMobileApp(false);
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

  it("leaves an earlier draft alone and opens another", () => {
    const earlier = useLandingDraftStore.getState().createDraft(null);
    render(<ProjectNewTaskHost />);

    requestNewTask("project-a");

    const fresh = drafts().filter((draft) => draft.id !== earlier);
    expect(fresh).toHaveLength(1);
    expect(boundProjectId(fresh[0].id)).toBe("project-a");
    expect(boundProjectId(earlier)).toBeUndefined();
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
    "reuses the phone's one empty composer for a project $project",
    ({ projectId, folders }) => {
      setMobileApp(true);
      const id = useLandingDraftStore.getState().createDraft(null);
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

  it("leaves the phone's written composer as it was and opens a new task for the project", () => {
    setMobileApp(true);
    const id = useLandingDraftStore.getState().createDraft(null);
    useLandingDraftStore.getState().addDraftResolvedFolders(id, [
      {
        hostId: "host-a",
        path: "/work/old",
        name: "old",
        repoIdentifier: null,
      },
    ]);
    const typed = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "half" }] },
      ],
    };
    useLandingDraftStore.getState().setDraftContent(id, typed, null);
    setLandingDraftProject(id, "project-remote");
    render(<ProjectNewTaskHost />);

    requestNewTask("project-a");

    const written = drafts().find((draft) => draft.id === id);
    const opened = drafts().filter((draft) => draft.id !== id);
    expect(opened).toHaveLength(1);
    expect(boundProjectId(opened[0].id)).toBe("project-a");
    expect(opened[0].workspace.folders).toEqual(["/work/web", "/work/api"]);
    expect(useLandingDraftStore.getState().activeDraftId).toBe(opened[0].id);
    expect(written?.content).toEqual(typed);
    expect(boundProjectId(id)).toBe("project-remote");
    expect(written?.workspace.folders).toEqual(["/work/old"]);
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

  it("keeps bindings while the project list is empty, as before it has loaded", () => {
    const bound = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(bound, "project-a");
    render(<ProjectNewTaskHost />);

    act(() => {
      useProjectsStore.setState({ projects: [] });
    });

    expect(boundProjectId(bound)).toBe("project-a");
  });
});
