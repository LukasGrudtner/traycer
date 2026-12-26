import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeleteProjectDialog } from "@/components/projects/delete-project-dialog";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const WEB = projectFixture({ id: "web", name: "Web" });
const API = projectFixture({ id: "api", name: "Api" });

function reset(): void {
  useProjectsStore.setState({ projects: [] });
  useSideTabStripStore.setState({
    foldedProjectIds: [],
    openIdleGroupKeys: [],
  });
  window.localStorage.clear();
}

beforeEach(reset);
afterEach(() => {
  cleanup();
  reset();
});

describe("deleting a folded project", () => {
  it("drops its folds and keeps the others", () => {
    useProjectsStore.setState({ projects: [WEB, API] });
    useSideTabStripStore.setState({
      foldedProjectIds: ["web", "api"],
      openIdleGroupKeys: ["project:web", "no-project"],
    });
    render(<DeleteProjectDialog project={WEB} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(useSideTabStripStore.getState()).toMatchObject({
      foldedProjectIds: ["api"],
      openIdleGroupKeys: ["no-project"],
    });
  });
});
