import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { ProjectsRow } from "@/components/home/projects-row";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const ALPHA = projectFixture({ id: "alpha", name: "Alpha" });
const BRAVO = projectFixture({ id: "bravo", name: "Bravo" });
const SHELVED = projectFixture({
  id: "shelved",
  name: "Shelved",
  archived: true,
});

function resetStores(): void {
  useProjectsStore.setState({ projects: [] });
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
  it("draws a chip and a New task per active project, in order, then New project", () => {
    useProjectsStore.setState({ projects: [BRAVO, SHELVED, ALPHA] });
    render(<ProjectsRow />);

    expect(buttonNames()).toEqual([
      "Bravo",
      "New task in Bravo",
      "Alpha",
      "New task in Alpha",
      "New project",
    ]);
  });

  it("offers New project alone with no projects, and asks for the create dialog", () => {
    render(<ProjectsRow />);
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
    render(<ProjectsRow />);

    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "alpha",
      tab: "tasks",
      noteId: null,
    });
  });

  it("requests a new task from the chip's button, without opening the project", () => {
    useProjectsStore.setState({ projects: [ALPHA] });
    render(<ProjectsRow />);

    fireEvent.click(screen.getByRole("button", { name: "New task in Alpha" }));

    const request = useProjectSurfaceStore.getState().newTaskRequest;
    expect(request?.projectId).toBe("alpha");
    expect(request?.requestId.length).toBeGreaterThan(0);
    expect(useProjectSurfaceStore.getState().page).toBeNull();
  });
});
