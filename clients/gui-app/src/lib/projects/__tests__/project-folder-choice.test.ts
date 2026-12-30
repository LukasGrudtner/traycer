import { describe, expect, it } from "vitest";
import type { WorktreeWorkspaceSummaryV15 } from "@traycer/protocol/host/worktree-schemas";
import { projectFolderChoices } from "@/lib/projects/project-folder-choice";
import { projectFolderKey } from "@/lib/projects/project-model";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";

const PATH = "/work/app";
const PROJECT = projectFixture({
  folders: [{ hostId: "host-a", workspacePath: PATH, name: "app", repo: null }],
});

function summary(input: {
  readonly isGitRepo: boolean;
  readonly mainBranch: string | null;
  readonly branch: string | null;
  readonly head: string | null;
}): WorktreeWorkspaceSummaryV15 {
  return {
    workspacePath: PATH,
    isGitRepo: input.isGitRepo,
    repoIdentifier: null,
    mainBranch: input.mainBranch,
    worktrees: [
      {
        worktreePath: PATH,
        branch: input.branch,
        head: input.head,
        isMain: true,
        isLocked: false,
      },
    ],
    scripts: null,
    repoBranchPrefix: { status: "absent" },
    resolvedAt: 1,
    presence: "present",
  };
}

const REPO_SUMMARY = summary({
  isGitRepo: true,
  mainBranch: "main",
  branch: "feature/checked-out",
  head: null,
});

function sourceOf(of: WorktreeWorkspaceSummaryV15): string | null {
  const choice = projectFolderChoices({
    project: PROJECT,
    pickedFolders: [],
    hostId: "host-a",
    summary: of,
  }).at(0);
  return choice?.kind === "worktree" && choice.branch.type === "new"
    ? choice.branch.source
    : null;
}

describe("projectFolderChoices", () => {
  it("starts a repository folder in a new worktree from its main branch", () => {
    expect(sourceOf(REPO_SUMMARY)).toBe("main");
  });

  it("starts from the checked-out branch where no main branch is known", () => {
    expect(
      sourceOf(
        summary({
          isGitRepo: true,
          mainBranch: null,
          branch: "feature/checked-out",
          head: null,
        }),
      ),
    ).toBe("feature/checked-out");
  });

  it("starts from the main branch with a detached HEAD", () => {
    expect(
      sourceOf(
        summary({
          isGitRepo: true,
          mainBranch: "main",
          branch: null,
          head: "a".repeat(40),
        }),
      ),
    ).toBe("main");
  });

  it("puts what the project's settings say before the main branch", () => {
    const saved = {
      kind: "local",
      workspacePath: PATH,
      repoIdentifier: null,
      isPrimary: false,
    } as const;

    expect(
      projectFolderChoices({
        project: {
          ...PROJECT,
          defaults: {
            harnessId: null,
            model: null,
            reasoningEffort: null,
            permissionMode: null,
            worktreeByFolderKey: {
              [projectFolderKey("host-a", PATH)]: saved,
            },
          },
        },
        pickedFolders: [],
        hostId: "host-a",
        summary: REPO_SUMMARY,
      }),
    ).toMatchObject([
      saved,
      { kind: "worktree", branch: { type: "new", source: "main" } },
    ]);
  });

  const unsaid: ReadonlyArray<
    { readonly folder: string } & Partial<
      Parameters<typeof projectFolderChoices>[0]
    >
  > = [
    { folder: "a draft in no project", project: null },
    { folder: "a folder that is not the project's", hostId: "host-b" },
    { folder: "no computer", hostId: null },
    {
      folder: "a folder whose mode was picked in the draft",
      pickedFolders: [projectFolderKey("host-a", PATH)],
    },
    {
      folder: "a folder that is not a repository",
      summary: summary({
        isGitRepo: false,
        mainBranch: null,
        branch: null,
        head: null,
      }),
    },
    {
      folder: "a repository with no commit",
      summary: summary({
        isGitRepo: true,
        mainBranch: "main",
        branch: "main",
        head: "0".repeat(40),
      }),
    },
  ];

  it("says nothing of a folder whose mode was picked, whatever is saved", () => {
    const key = projectFolderKey("host-a", PATH);

    expect(
      projectFolderChoices({
        project: {
          ...PROJECT,
          defaults: {
            harnessId: null,
            model: null,
            reasoningEffort: null,
            permissionMode: null,
            worktreeByFolderKey: {
              [key]: {
                kind: "local",
                workspacePath: PATH,
                repoIdentifier: null,
                isPrimary: false,
              },
            },
          },
        },
        pickedFolders: [key],
        hostId: "host-a",
        summary: REPO_SUMMARY,
      }),
    ).toEqual([]);
  });

  it.each(unsaid)("says nothing of $folder", ({ folder: _, ...given }) => {
    expect(
      projectFolderChoices({
        project: PROJECT,
        pickedFolders: [],
        hostId: "host-a",
        summary: REPO_SUMMARY,
        ...given,
      }),
    ).toEqual([]);
  });
});
