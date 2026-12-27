/**
 * Where a task started from code works: each Git folder in a new worktree of
 * its own, and never the person's checkout.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  WorktreeFolderIntent,
  WorktreeWorkspaceSummaryV15,
} from "@traycer/protocol/host/worktree-schemas";
import { projectFolderKey } from "@/lib/projects/project-model";
import {
  createError,
  fakeComputer,
  folder,
  gitSummary,
  HOST_ID,
  onlyCreate,
  plainSummary,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type CreateRequest,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";

const APP = folder("/work/app", "App", "web-app");
const API = folder("/work/api", "api", null);
const DOCS = folder("/work/docs", "docs", null);

let computer: FakeComputer;

beforeEach(() => {
  resetStartTaskState();
  signIn();
  computer = fakeComputer();
  computer.summaries = [
    gitSummary("/work/app", {}),
    gitSummary("/work/api", {}),
    plainSummary("/work/docs"),
  ];
});

afterEach(() => {
  computer.queryClient.clear();
  resetStartTaskState();
});

function entriesOf(create: CreateRequest) {
  return create.chat?.worktreeIntent?.entries ?? [];
}

type NewBranch = Extract<
  Extract<WorktreeFolderIntent, { readonly kind: "worktree" }>["branch"],
  { readonly type: "new" }
>;
type ReturnedBranch = NewBranch & { readonly path: string };

function newBranches(create: CreateRequest): ReturnedBranch[] {
  return entriesOf(create).flatMap((entry) =>
    entry.kind === "worktree" && entry.branch.type === "new"
      ? [{ path: entry.workspacePath, ...entry.branch }]
      : [],
  );
}

function retryIdentityOf(branch: ReturnedBranch): string | null {
  return "retryIdentity" in branch ? branch.retryIdentity : null;
}

describe("the worktrees", () => {
  it("gives each of two repositories a new branch of its own", async () => {
    seedProject({ folders: [APP, API] });

    const anyText: unknown = expect.any(String);

    await start(computer, request({}));

    const { request: sent } = onlyCreate(computer);
    expect(entriesOf(sent)).toEqual(
      ["/work/app", "/work/api"].map((workspacePath, index): unknown => ({
        kind: "worktree",
        workspacePath,
        repoIdentifier: null,
        isPrimary: index === 0,
        scripts: null,
        branch: {
          type: "new",
          name: anyText,
          source: "development",
          carryUncommittedChanges: false,
          collision: "random",
          retryIdentity: anyText,
        },
      })),
    );
    const [app, api] = newBranches(sent);
    expect(app.name).not.toBe(api.name);
    expect(retryIdentityOf(app)).not.toBe(retryIdentityOf(api));
  });

  it("asks for the block's branch, a taken one getting a suffix", async () => {
    seedProject({ folders: [APP] });

    await start(computer, request({ branch: "feat/export" }));

    expect(newBranches(onlyCreate(computer).request)).toEqual([
      expect.objectContaining({
        type: "new",
        name: "feat/export",
        source: "development",
        collision: "random",
      }),
    ]);
  });

  it.each([
    "",
    "HEAD",
    "@",
    "two words",
    "feat/",
    "feat.",
    "a..b",
    "-flag",
    "x".repeat(201),
  ])("generates a name in place of %j", async (branch) => {
    seedProject({ folders: [APP] });

    await start(computer, request({ branch }));

    const [made] = newBranches(onlyCreate(computer).request);
    expect(made.name).not.toBe(branch);
    expect(made.name.length).toBeGreaterThan(0);
  });

  it("asks the same of the computer on every attempt", async () => {
    seedProject({ folders: [APP, API] });
    computer.create = () => Promise.reject(createError("No space left."));

    await start(computer, request({}));
    await start(computer, request({ asked: "click" }));

    expect(computer.creates).toHaveLength(2);
    expect(newBranches(computer.creates[1])).toEqual(
      newBranches(computer.creates[0]),
    );
  });

  it.each([
    {
      choice: {
        type: "new" as const,
        name: "old",
        source: "release",
        carryUncommittedChanges: true,
      },
      source: "release",
    },
    { choice: { type: "existing" as const, name: "stable" }, source: "stable" },
  ])(
    "starts from the project's $source branch, carrying nothing",
    async ({ choice, source }) => {
      seedProject({
        folders: [APP],
        defaults: {
          harnessId: null,
          model: null,
          reasoningEffort: null,
          permissionMode: null,
          worktreeByFolderKey: {
            [projectFolderKey(HOST_ID, "/work/app")]: {
              kind: "worktree",
              workspacePath: "/work/app",
              repoIdentifier: null,
              isPrimary: true,
              scripts: null,
              branch: choice,
            },
          },
        },
      });

      await start(computer, request({}));

      expect(newBranches(onlyCreate(computer).request)).toEqual([
        expect.objectContaining({ source, carryUncommittedChanges: false }),
      ]);
    },
  );

  const savedBranch = (name: string) => ({
    harnessId: null,
    model: null,
    reasoningEffort: null,
    permissionMode: null,
    worktreeByFolderKey: {
      [projectFolderKey(HOST_ID, "/work/app")]: {
        kind: "worktree" as const,
        workspacePath: "/work/app",
        repoIdentifier: null,
        isPrimary: true,
        scripts: null,
        branch: { type: "existing" as const, name },
      },
    },
  });

  it("skips a saved branch that was deleted", async () => {
    seedProject({ folders: [APP], defaults: savedBranch("gone") });

    await start(computer, request({}));

    expect(newBranches(onlyCreate(computer).request)).toEqual([
      expect.objectContaining({ source: "development" }),
    ]);
  });

  it("creates nothing when a saved branch cannot be looked for", async () => {
    seedProject({ folders: [APP], defaults: savedBranch("release") });
    computer.branches = null;

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "Could not read the branches of App on Laptop.",
    });
    expect(computer.creates).toHaveLength(0);
  });

  const checkedOut = {
    worktreePath: "/work/app",
    branch: "wip",
    head: "abc123",
    isMain: true,
    isLocked: false,
  };

  it.each([
    { name: "another branch checked out", worktree: checkedOut },
    { name: "a detached checkout", worktree: { ...checkedOut, branch: null } },
  ])(
    "starts from the repository's main branch with $name",
    async ({ worktree }) => {
      seedProject({ folders: [APP] });
      computer.summaries = [
        gitSummary("/work/app", { mainBranch: "main", worktrees: [worktree] }),
      ];

      await start(computer, request({}));

      expect(newBranches(onlyCreate(computer).request)).toEqual([
        expect.objectContaining({ source: "main" }),
      ]);
    },
  );

  it("starts from the checked-out branch where there is no main branch", async () => {
    seedProject({ folders: [APP] });
    computer.summaries = [
      gitSummary("/work/app", { mainBranch: null, worktrees: [checkedOut] }),
    ];

    await start(computer, request({}));

    expect(newBranches(onlyCreate(computer).request)).toEqual([
      expect.objectContaining({ source: "wip" }),
    ]);
  });

  it("makes a new worktree even where the project says the local folder", async () => {
    seedProject({
      folders: [APP],
      defaults: {
        harnessId: null,
        model: null,
        reasoningEffort: null,
        permissionMode: null,
        worktreeByFolderKey: {
          [projectFolderKey(HOST_ID, "/work/app")]: {
            kind: "local",
            workspacePath: "/work/app",
            repoIdentifier: null,
            isPrimary: true,
          },
        },
      },
    });
    computer.summaries = [
      gitSummary("/work/app", { mainBranch: "main", worktrees: [checkedOut] }),
    ];

    await start(computer, request({}));

    expect(newBranches(onlyCreate(computer).request)).toEqual([
      expect.objectContaining({ source: "main" }),
    ]);
  });

  it("uses a folder that is not a Git repository as it is", async () => {
    seedProject({ folders: [APP, DOCS] });

    await start(computer, request({}));

    expect(entriesOf(onlyCreate(computer).request)).toEqual([
      expect.objectContaining({
        kind: "worktree",
        workspacePath: "/work/app",
      }),
      {
        kind: "local",
        workspacePath: "/work/docs",
        repoIdentifier: null,
        isPrimary: false,
      },
    ]);
  });

  it("reports the branches the computer names, else those asked for", async () => {
    seedProject({ folders: [APP] });
    computer.bindingBranches = ["feat/export-2"];

    await expect(
      start(computer, request({ branch: "feat/export" })),
    ).resolves.toMatchObject({ branches: ["feat/export-2"] });

    computer.bindingBranches = [];
    await expect(
      start(computer, request({ branch: "feat/export", blockIndex: 1 })),
    ).resolves.toMatchObject({ branches: ["feat/export"] });
  });
});

describe("never the person's folder", () => {
  const detached = {
    worktreePath: "/work/api",
    branch: null,
    head: "abc123",
    isMain: true,
    isLocked: false,
  };
  const unborn = { ...detached, branch: "main", head: "0".repeat(40) };

  it.each<{
    readonly name: string;
    readonly api: Partial<WorktreeWorkspaceSummaryV15> | null;
    readonly reason: string;
  }>([
    {
      name: "a folder not yet checked",
      api: { resolvedAt: null, isGitRepo: false },
      reason: "Could not check the folder api on Laptop.",
    },
    {
      name: "a folder the computer says nothing about",
      api: null,
      reason: "Could not check the folder api on Laptop.",
    },
    {
      name: "a folder that is gone",
      api: { presence: "absent", isGitRepo: false },
      reason: "The folder api is not on Laptop any more.",
    },
    {
      name: "a detached checkout",
      api: { mainBranch: null, worktrees: [detached] },
      reason: "The folder api has no branch to start from.",
    },
    {
      name: "a branch with no commit",
      api: { mainBranch: "main", worktrees: [unborn] },
      reason: "The folder api has no commit to start from.",
    },
    {
      name: "a checkout with no commit beside a main branch",
      api: { mainBranch: "main", worktrees: [{ ...unborn, branch: "dev" }] },
      reason: "The folder api has no commit to start from.",
    },
  ])("creates nothing for $name", async ({ api, reason }) => {
    seedProject({ folders: [APP, API] });
    computer.summaries = [
      gitSummary("/work/app", {}),
      ...(api === null ? [] : [gitSummary("/work/api", api)]),
    ];

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason,
    });
    expect(computer.creates).toHaveLength(0);
  });

  it("creates nothing when the folders cannot be read", async () => {
    seedProject({ folders: [APP] });
    computer.listFails = true;

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "Could not read the project's folders on Laptop.",
    });
    expect(computer.creates).toHaveLength(0);
  });

  it("makes no second attempt in the folder when the worktree fails", async () => {
    seedProject({ folders: [APP] });
    computer.create = () =>
      Promise.reject(createError("git worktree add failed"));

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason: "The task could not be created.",
    });
    expect(entriesOf(onlyCreate(computer).request)).toEqual([
      expect.objectContaining({ kind: "worktree" }),
    ]);
  });
});

describe("which folders", () => {
  it("makes a task without folders for a project that has none", async () => {
    seedProject({ folders: [] });

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "started",
      branches: [],
    });
    expect(onlyCreate(computer).chat.worktreeIntent).toBeNull();
  });

  it("says where to add one when the folders are all on other computers", async () => {
    seedProject({ folders: [{ ...APP, hostId: "another" }] });

    await expect(start(computer, request({}))).resolves.toEqual({
      status: "failed",
      reason:
        "This project has no folder on Laptop. Add one in the project's Repositories tab.",
    });
    expect(computer.creates).toHaveLength(0);
  });

  it.each([
    { names: ["app"], paths: ["/work/app"] },
    { names: [" WEB-APP "], paths: ["/work/app"] },
    { names: ["API", "Docs"], paths: ["/work/api", "/work/docs"] },
  ])("takes only $names, without case", async ({ names, paths }) => {
    seedProject({ folders: [APP, API, DOCS] });

    await start(computer, request({ folderNames: names }));

    const entries = entriesOf(onlyCreate(computer).request);
    expect(entries.map((entry) => entry.workspacePath)).toEqual(paths);
    expect(entries[0].isPrimary).toBe(true);
  });

  it("lists the valid names when one matches nothing", async () => {
    seedProject({ folders: [APP, API] });

    await expect(
      start(computer, request({ folderNames: ["app", "web"] })),
    ).resolves.toEqual({
      status: "failed",
      reason:
        "Unknown folder: web. This project's folders on Laptop: App, api.",
    });
    expect(computer.creates).toHaveLength(0);
  });
});
