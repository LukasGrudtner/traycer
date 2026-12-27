import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { ProjectsRow } from "@/components/home/projects-row";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const DRAFT_ID = "draft-1";
const ALPHA = projectFixture({ id: "alpha", name: "Alpha" });
const BRAVO = projectFixture({ id: "bravo", name: "Bravo" });
const SHELVED = projectFixture({
  id: "shelved",
  name: "Shelved",
  archived: true,
});

function resetStores(): void {
  useProjectsStore.setState({ projects: [] });
  useLandingDraftStore.setState({ drafts: [], unmintedProjectBindings: {} });
  useProjectSurfaceStore.setState({
    page: null,
    createDialog: null,
    newTaskRequest: null,
    deleteDialog: null,
  });
  window.localStorage.clear();
}

function row(): HTMLElement {
  return screen.getByRole("region", { name: "Projects" });
}

/** Each button's name: its `aria-label`, or else its text. */
function buttonNames(): ReadonlyArray<string | null> {
  return within(row())
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);
}

beforeEach(resetStores);

afterEach(() => {
  cleanup();
  resetStores();
});

describe("the start page's Projects row", () => {
  it(
    "draws a chip and a " + " per active project, in order, then New project",
    () => {
      useProjectsStore.setState({ projects: [BRAVO, SHELVED, ALPHA] });
      render(<ProjectsRow draftId={DRAFT_ID} />);

      expect(buttonNames()).toEqual([
        "Bravo",
        "Add this task to Bravo",
        "Alpha",
        "Add this task to Alpha",
        "New project",
      ]);
    },
  );

  it("offers New project alone with no projects, and asks for the create dialog", () => {
    render(<ProjectsRow draftId={DRAFT_ID} />);
    expect(buttonNames()).toEqual(["New project"]);

    fireEvent.click(screen.getByRole("button", { name: "New project" }));

    expect(useProjectSurfaceStore.getState().createDialog).toEqual({
      fileTaskId: null,
      fileTaskTitle: null,
      bindDraftId: null,
    });
  });

  it("opens a project's tasks from its chip", () => {
    useProjectsStore.setState({ projects: [ALPHA] });
    render(<ProjectsRow draftId={DRAFT_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab: "tasks",
      noteId: null,
    });
  });

  it("puts the page's task in a project, moves it to another, and takes it out", () => {
    useProjectsStore.setState({ projects: [ALPHA, BRAVO] });
    render(<ProjectsRow draftId={DRAFT_ID} />);
    const press = (name: string): void => {
      fireEvent.click(screen.getByRole("button", { name }));
    };
    const projectId = (): string | null =>
      landingDraftProjectBinding(useLandingDraftStore.getState(), DRAFT_ID)
        ?.projectId ?? null;

    press("Add this task to Alpha");
    expect(projectId()).toBe("alpha");

    press("Add this task to Bravo");
    expect(projectId()).toBe("bravo");

    press("Remove this task from Bravo");
    expect(projectId()).toBeNull();
    expect(useProjectSurfaceStore.getState()).toMatchObject({
      newTaskRequest: null,
      page: null,
    });
  });

  it("marks the project the page's draft is for, and follows a change of it", () => {
    useProjectsStore.setState({ projects: [ALPHA, BRAVO] });
    render(<ProjectsRow draftId={DRAFT_ID} />);
    const marked = (): ReadonlyArray<string | null> =>
      within(row())
        .queryAllByRole("button", { current: true })
        .map((button) => button.textContent);
    expect(marked()).toEqual([]);

    act(() => setLandingDraftProject(DRAFT_ID, "bravo"));
    expect(marked()).toEqual(["Bravo"]);

    act(() => setLandingDraftProject(DRAFT_ID, "alpha"));
    expect(marked()).toEqual(["Alpha"]);

    act(() => setLandingDraftProject(DRAFT_ID, null));
    expect(marked()).toEqual([]);
  });

  it("leaves the row unmarked for another draft's project", () => {
    useProjectsStore.setState({ projects: [ALPHA] });
    render(<ProjectsRow draftId={DRAFT_ID} />);

    act(() => setLandingDraftProject("draft-2", "alpha"));

    expect(within(row()).queryByRole("button", { current: true })).toBeNull();
  });
});
