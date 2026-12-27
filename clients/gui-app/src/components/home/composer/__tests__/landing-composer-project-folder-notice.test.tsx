/**
 * The line a new task shows when its project has no folder on the computer,
 * through the real composer, project chip and stores; only the computer's
 * folder chooser is faked.
 */
import {
  HOST_ID,
  nextDraftId,
  OTHER_HOST_ID,
  pickProject,
  renderStartPage,
  setUpComposerWorld,
  tearDownComposerWorld,
} from "./project-composer-harness";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { noteProjectFolderListPick } from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import {
  readStagedWorktreeIntent,
  useWorktreeIntentStagingStore,
} from "@/stores/worktree/worktree-intent-staging-store";
import { useWorkspaceFoldersStore } from "@/stores/workspace/workspace-folders-store";

const chooser = vi.hoisted(() => ({
  pickAndPrepareFolders: vi.fn(),
}));

vi.mock("@/hooks/workspace/use-workspace-folder-actions", () => ({
  useWorkspaceFolderActionsForClient: () => ({
    pickAndPrepareFolders: chooser.pickAndPrepareFolders,
    isPreparing: false,
  }),
}));

beforeEach(() => {
  setUpComposerWorld();
  chooser.pickAndPrepareFolders.mockResolvedValue({
    hostId: HOST_ID,
    folders: [
      {
        workspacePath: "/work/chosen",
        workspaceName: "chosen",
        repoIdentifier: null,
      },
    ],
    repoIdentifiers: [],
  });
});

afterEach(() => {
  cleanup();
  tearDownComposerWorld();
  chooser.pickAndPrepareFolders.mockReset();
});

function seedProjectElsewhere(): void {
  useProjectsStore.setState({
    projects: [
      projectFixture({
        folders: [
          {
            hostId: OTHER_HOST_ID,
            workspacePath: "/work/away",
            name: "away",
            repo: null,
          },
        ],
      }),
    ],
  });
}

function draftFolders(draftId: string): ReadonlyArray<string> | undefined {
  return useLandingDraftStore
    .getState()
    .drafts.find((draft) => draft.id === draftId)?.workspace.folders;
}

const ADD = "Add folder to project";

describe("a new task whose project has no folder on the computer", () => {
  it("says so, and that it would start without a repo", async () => {
    seedProjectElsewhere();
    renderStartPage(nextDraftId(), null);

    await pickProject("Project A");

    expect(
      screen.getByText(
        "Project A has no folder on This computer. This task would start without a repo.",
      ),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: ADD })).toBeDefined();
  });

  it("says nothing of the repo where the task has a folder of its own", async () => {
    seedProjectElsewhere();
    useWorkspaceFoldersStore.getState().addResolvedFolders(HOST_ID, [
      {
        hostId: HOST_ID,
        path: "/work/remembered",
        name: "remembered",
        repoIdentifier: null,
      },
    ]);
    renderStartPage(nextDraftId(), null);

    await pickProject("Project A");

    expect(
      screen.getByText("Project A has no folder on This computer."),
    ).toBeDefined();
  });

  it("adds the chosen folder to the project and to the task", async () => {
    seedProjectElsewhere();
    const draftId = nextDraftId();
    renderStartPage(draftId, null);
    await pickProject("Project A");

    await userEvent.click(screen.getByRole("button", { name: ADD }));

    await waitFor(() => {
      expect(draftFolders(draftId)).toEqual(["/work/chosen"]);
    });
    expect(
      useProjectsStore
        .getState()
        .projects[0]?.folders.map((folder) => folder.workspacePath),
    ).toEqual(["/work/away", "/work/chosen"]);
    expect(screen.queryByRole("button", { name: ADD })).toBeNull();
  });

  it("drops the choice staged for the added folder, to take the project's", async () => {
    seedProjectElsewhere();
    const draftId = nextDraftId();
    renderStartPage(draftId, null);
    await pickProject("Project A");
    const key = { surface: "landing", hostId: HOST_ID, draftId } as const;
    useWorktreeIntentStagingStore.getState().stageEntry(key, {
      kind: "local",
      workspacePath: "/work/chosen",
      repoIdentifier: null,
      isPrimary: true,
    });

    await userEvent.click(screen.getByRole("button", { name: ADD }));

    await waitFor(() => {
      expect(draftFolders(draftId)).toEqual(["/work/chosen"]);
    });
    expect(readStagedWorktreeIntent(key)).toBeNull();
  });

  it("keeps the folders the person added beside the chosen one", async () => {
    seedProjectElsewhere();
    const draftId = nextDraftId();
    useLandingDraftStore.getState().createDraftWithId(draftId, null);
    useLandingDraftStore.getState().addDraftResolvedFolders(draftId, [
      {
        hostId: HOST_ID,
        path: "/work/own",
        name: "own",
        repoIdentifier: null,
      },
    ]);
    noteProjectFolderListPick(draftId);
    renderStartPage(draftId, null);
    await pickProject("Project A");

    await userEvent.click(screen.getByRole("button", { name: ADD }));

    await waitFor(() => {
      expect(draftFolders(draftId)).toEqual(["/work/own", "/work/chosen"]);
    });
  });

  it("leaves a project with a folder there alone", async () => {
    useProjectsStore.setState({
      projects: [
        projectFixture({
          folders: [
            {
              hostId: HOST_ID,
              workspacePath: "/work/here",
              name: "here",
              repo: null,
            },
          ],
        }),
      ],
    });
    renderStartPage(nextDraftId(), null);

    await pickProject("Project A");

    expect(screen.queryByRole("button", { name: ADD })).toBeNull();
  });
});
