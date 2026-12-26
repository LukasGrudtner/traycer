import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProjectKnowledgeTab } from "@/components/projects/project-knowledge-tab";
import { formatByteSize } from "@/lib/format-byte-size";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextFile } from "@/lib/projects/project-context-file";
import type { Project, ProjectNote } from "@/lib/projects/project-model";

function renderTab(project: Project, noteId: string | null): void {
  render(
    <ProjectKnowledgeTab
      project={project}
      draft={null}
      onDraftChange={() => undefined}
      noteId={noteId}
      onSelectNote={() => undefined}
      leave={(action) => action()}
    />,
  );
}

function openPreview(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Preview file" }));
  return screen.getByRole("dialog", { name: "Preview file" });
}

function note(overrides: Partial<ProjectNote>): ProjectNote {
  return {
    id: "note-a",
    title: "Saved note",
    body: "Body",
    includeInNewTasks: false,
    updatedAt: 1,
    source: null,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe("Preview file on the Knowledge tab", () => {
  it("shows the file a new task would be given, with its size in bytes", () => {
    const project = projectFixture({
      description: "Déjà vu — café ☕",
      instructions: "Écrivez en français.",
    });
    const file = buildProjectContextFile(project);
    if (file === null) throw new Error("the project has a context file");
    const bytes = new TextEncoder().encode(file.text).length;
    expect(bytes).not.toBe(file.text.length);
    renderTab(project, null);

    const dialog = openPreview();

    expect(dialog.querySelector("pre")?.textContent).toBe(file.text);
    expect(
      screen.getByText(`${file.fileName}, ${formatByteSize(bytes)}.`),
    ).toBeTruthy();
  });

  it("says there is nothing to attach, and shows no file", () => {
    renderTab(projectFixture({}), null);

    const dialog = openPreview();

    expect(
      screen.getByText(
        "There is nothing to attach. Add a description or instructions, or include a note.",
      ),
    ).toBeTruthy();
    expect(dialog.querySelector("pre")).toBeNull();
  });
});

describe("a note's source on the Knowledge tab", () => {
  it("names the artifact a note was saved from", () => {
    const saved = note({
      source: { taskId: "task-1", artifactTitle: "Release plan" },
    });

    renderTab(projectFixture({ notes: [saved] }), saved.id);

    expect(screen.getByText("From “Release plan”")).toBeTruthy();
  });

  it("shows no source line for a note written by hand", () => {
    const written = note({});

    renderTab(projectFixture({ notes: [written] }), written.id);

    expect(screen.getByRole("textbox", { name: "Title" })).toBeTruthy();
    expect(screen.queryByText(/^From “/)).toBeNull();
  });
});
