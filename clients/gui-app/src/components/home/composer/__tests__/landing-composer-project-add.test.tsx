/**
 * A project's "+" on the start page, with the real composer: the task being
 * written goes in the project, and no other is opened.
 */
import {
  doc,
  HOST_ID,
  nextDraftId,
  renderStartPage,
  setUpComposerWorld,
  tearDownComposerWorld,
  write,
} from "./project-composer-harness";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectsRow } from "@/components/home/projects-row";
import { ProjectNewTaskHost } from "@/components/projects/project-new-task-host";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  useLandingDraftStore,
  type LandingDraftTab,
} from "@/stores/home/landing-draft-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useWorkspaceFoldersStore } from "@/stores/workspace/workspace-folders-store";

const PROMPT = doc(["Fix the login page"]);

beforeEach(() => {
  setUpComposerWorld();
  useWorkspaceFoldersStore.getState().addResolvedFolders(HOST_ID, [
    {
      path: "/work/remembered",
      name: "remembered",
      repoIdentifier: null,
      hostId: HOST_ID,
    },
  ]);
  useProjectsStore.setState({
    projects: [
      projectFixture({
        name: "Alpha",
        folders: [
          {
            hostId: HOST_ID,
            workspacePath: "/work/alpha",
            name: "alpha",
            repo: null,
          },
        ],
      }),
    ],
  });
});
afterEach(tearDownComposerWorld);

function renderPage(): string {
  const draftId = nextDraftId();
  renderStartPage(
    draftId,
    <>
      <ProjectsRow draftId={draftId} />
      <ProjectNewTaskHost />
    </>,
  );
  return draftId;
}

function addToAlpha(): void {
  fireEvent.click(
    screen.getByRole("button", { name: "Add this task to Alpha" }),
  );
}

function onlyDraft(): LandingDraftTab {
  const { drafts } = useLandingDraftStore.getState();
  expect(drafts).toHaveLength(1);
  return drafts[0];
}

describe('a project\'s "+" on the start page', () => {
  it("keeps the written prompt, in the same task, with the project's folders", async () => {
    const draftId = renderPage();
    write(PROMPT);
    await waitFor(() => {
      expect(onlyDraft().workspace.folders).toEqual(["/work/remembered"]);
    });

    addToAlpha();

    const draft = onlyDraft();
    expect(draft).toMatchObject({ id: draftId, content: PROMPT });
    expect(draft.projectBinding?.projectId).toBe("project-a");
    expect(draft.workspace.folders).toEqual(["/work/alpha"]);
  });

  it("does the same when pressed before anything is written", async () => {
    const draftId = renderPage();
    expect(useLandingDraftStore.getState().drafts).toEqual([]);

    addToAlpha();
    await waitFor(() => {
      expect(onlyDraft().workspace.folders).toEqual(["/work/alpha"]);
    });
    write(PROMPT);

    await waitFor(() => {
      expect(onlyDraft()).toMatchObject({ id: draftId, content: PROMPT });
    });
    expect(onlyDraft().projectBinding?.projectId).toBe("project-a");
  });
});
