/**
 * A project's defaults on a new task, through the real composer, toolbar store,
 * draft store and send actions; the catalog and the create request are the
 * harness's.
 */
import {
  computer,
  createTerminalAgent,
  creates,
  doc,
  draftSettings,
  HOST_ID,
  lastUsed,
  nextDraftId,
  OTHER_HOST_ID,
  pickProject,
  renderStartPage,
  send,
  startTerminalAgent,
  setUpComposerWorld,
  tearDownComposerWorld,
  toolbar,
  USUAL,
  valueAt,
  write,
} from "./project-composer-harness";
import {
  act,
  cleanup,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  folderFixtures,
  projectFixture,
} from "@/lib/projects/__tests__/project-fixtures";
import {
  projectFolderKey,
  type ProjectTaskDefaults,
} from "@/lib/projects/project-model";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import {
  moveLandingDraftFolders,
  noteProjectFolderListPick,
  restoreLandingDraftFolders,
  setLandingDraftProject,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import { LandingDraftKeyContext } from "@/components/home/composer/landing-draft-key-context";
import { useHomeWorkspaceSource } from "@/components/home/host-workspace-selector/use-home-workspace-source";
import { useProjectsStore } from "@/stores/projects/projects-store";
import {
  readStagedWorktreeIntent,
  useWorktreeIntentStagingStore,
} from "@/stores/worktree/worktree-intent-staging-store";
import { useWorkspaceFoldersStore } from "@/stores/workspace/workspace-folders-store";

const UNAVAILABLE_LINE = /default model isn't available/;
const UNREAD_LINE = /defaults couldn't be applied/;

const CODEX_DEFAULTS: ProjectTaskDefaults = {
  harnessId: "codex",
  model: "gpt-6-astra",
  reasoningEffort: "high",
  permissionMode: "full_access",
  worktreeByFolderKey: {},
};

const APPLIED_CODEX = {
  harnessId: "codex",
  model: "gpt-6-astra",
  reasoningEffort: "high",
  permissionMode: "full_access",
};

function seedProject(defaults: ProjectTaskDefaults): void {
  useProjectsStore.setState({ projects: [projectFixture({ defaults })] });
}

function newDraft(): string {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  return draftId;
}

/** A draft already in the project when its page is drawn. */
function renderProjectDraft(): string {
  const draftId = newDraft();
  setLandingDraftProject(draftId, "project-a");
  renderStartPage(draftId, null);
  return draftId;
}

function queuedFor(draftId: string): string | undefined {
  return useLandingProjectStore.getState().queuedDefaultsByDraftId[draftId];
}

function expectShownModel(harnessId: string, modelSlug: string): void {
  expect(toolbar().getState().selection).toMatchObject({
    harnessId,
    modelSlug,
  });
}

function lastModelOf(harnessId: "codex"): string {
  return useComposerHarnessMemoryStore
    .getState()
    .resolveHarnessSwitch(HOST_ID, harnessId).modelSlug;
}

/** The project's own model on the draft, with nothing of the person's yet. */
async function applyProjectA(): Promise<string> {
  const draftId = renderProjectDraft();
  await waitFor(() => {
    expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
  });
  await waitFor(() => {
    expectShownModel("codex", "gpt-6-astra");
  });
  return draftId;
}

async function sendTask(): Promise<void> {
  write(doc(["ship it"]));
  await send();
  await waitFor(() => {
    expect(creates()).toHaveLength(1);
  });
}

/** Project A holds two folders on this computer, Project B another one. */
function seedProjectWithFolders(): void {
  useProjectsStore.setState({
    projects: [
      projectFixture({
        folders: folderFixtures(2).map((folder) => ({
          ...folder,
          hostId: HOST_ID,
        })),
      }),
      projectFixture({
        id: "project-b",
        name: "Project B",
        folders: [
          { hostId: HOST_ID, workspacePath: "/work/b", name: "b", repo: null },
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

function addOwnFolder(draftId: string): void {
  useLandingDraftStore
    .getState()
    .addDraftResolvedFolders(draftId, [
      { hostId: HOST_ID, path: "/work/own", name: "own", repoIdentifier: null },
    ]);
  noteProjectFolderListPick(draftId);
}

beforeEach(setUpComposerWorld);
afterEach(tearDownComposerWorld);

describe("a new task in a project with defaults", () => {
  it("starts with the project's model, effort and permission mode, on the draft only", async () => {
    seedProject(CODEX_DEFAULTS);

    const draftId = renderProjectDraft();

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
    });
    await waitFor(() => {
      expectShownModel("codex", "gpt-6-astra");
    });
    expect(queuedFor(draftId)).toBeUndefined();
    expect(screen.queryByText(UNAVAILABLE_LINE)).toBeNull();
    expect(lastUsed()).toEqual(USUAL);
    expect(lastModelOf("codex")).toBe("");
  });

  it("does the same when the project is picked on a page with no draft yet", async () => {
    seedProject(CODEX_DEFAULTS);
    const draftId = nextDraftId();
    renderStartPage(draftId, null);
    expect(useLandingDraftStore.getState().drafts).toEqual([]);

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
    });
    expect(lastUsed()).toEqual(USUAL);
  });

  it.each([
    { missing: "agent", codexAvailable: false, model: "gpt-6-astra" },
    { missing: "model", codexAvailable: true, model: "gpt-gone" },
  ])(
    "keeps the usual choice and says so when the $missing is not available, until the person picks",
    async ({ codexAvailable, model }) => {
      computer.setCodexAvailable(codexAvailable);
      seedProject({ ...CODEX_DEFAULTS, model, permissionMode: null });

      const draftId = renderProjectDraft();

      await screen.findByText(UNAVAILABLE_LINE);
      expectShownModel("claude", "sonnet-5.5");
      expect(draftSettings(draftId)).toEqual(USUAL);

      act(() => {
        toolbar().getState().setReasoning("high");
      });
      expect(screen.queryByText(UNAVAILABLE_LINE)).toBeNull();

      cleanup();
      renderStartPage(draftId, null);
      expect(screen.queryByText(UNAVAILABLE_LINE)).toBeNull();
      expect(queuedFor(draftId)).toBeUndefined();
    },
  );

  it("leaves the person's last-used settings as they were when the task is sent", async () => {
    seedProject({
      ...CODEX_DEFAULTS,
      harnessId: "claude",
      model: "sonnet-5.5",
    });
    const draftId = renderProjectDraft();
    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        reasoningEffort: "high",
        permissionMode: "full_access",
      });
    });

    await sendTask();

    const epicId = valueAt(creates()[0], ["epic", "id"]);
    if (typeof epicId !== "string") throw new Error("expected a task id");
    // The task itself records what it was sent with.
    expect(
      useComposerRunSettingsStore
        .getState()
        .getEpicRunSettings(epicId, HOST_ID),
    ).toMatchObject({
      reasoningEffort: "high",
      permissionMode: "full_access",
    });
    expect(lastUsed()).toEqual(USUAL);
  });

  it("changes nothing on a draft with no project", () => {
    seedProject(CODEX_DEFAULTS);
    const draftId = newDraft();

    renderStartPage(draftId, null);

    expect(queuedFor(draftId)).toBeUndefined();
    expect(draftSettings(draftId)).toEqual(USUAL);
    expectShownModel("claude", "sonnet-5.5");
  });
});

describe("the agent's remembered model on a project draft", () => {
  it("is not replaced by the project's model when the person changes the permission mode", async () => {
    useComposerHarnessMemoryStore.getState().record(HOST_ID, {
      ...USUAL,
      harnessId: "codex",
      model: "gpt-older",
    });
    seedProject({ ...CODEX_DEFAULTS, permissionMode: null });
    const draftId = renderProjectDraft();
    await waitFor(() => {
      expectShownModel("codex", "gpt-6-astra");
    });
    // Unconfirmed selections are never remembered, which would prove nothing.
    expect(toolbar().getState().selectionCatalogConfirmed).toBe(true);

    act(() => {
      toolbar().getState().setPermission("full_access");
    });

    // The change reached the composer's settings handler.
    expect(draftSettings(draftId)).toMatchObject({
      model: "gpt-6-astra",
      permissionMode: "full_access",
    });
    expect(lastModelOf("codex")).toBe("gpt-older");
  });
});

describe("the project's folders on a chip pick", () => {
  it("are selected on a draft with none", async () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    renderStartPage(draftId, null);
    expect(draftFolders(draftId)).toEqual([]);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
  });

  it("are not selected on a draft that has folders", async () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    addOwnFolder(draftId);
    renderStartPage(draftId, null);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/own"]);
  });

  it("are swapped for the next project's while they are untouched", async () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    renderStartPage(draftId, null);
    await pickProject("Project A");

    await pickProject("Project B");

    expect(draftFolders(draftId)).toEqual(["/work/b"]);
  });

  it.each([
    { pick: "Project B", after: "the person added a folder", added: true },
    { pick: "No project", after: "picking the first one", added: false },
  ])("stay when $pick is picked after $after", async ({ pick, added }) => {
    seedProjectWithFolders();
    const draftId = newDraft();
    renderStartPage(draftId, null);
    await pickProject("Project A");
    if (added) {
      act(() => {
        addOwnFolder(draftId);
      });
    }
    const held = draftFolders(draftId);
    expect(held).toHaveLength(added ? 3 : 2);

    await pickProject(pick);

    expect(draftFolders(draftId)).toEqual(held);
  });

  it("make the draft of a page that had none and shows no folders", async () => {
    seedProjectWithFolders();
    const draftId = nextDraftId();
    renderStartPage(draftId, null);
    expect(useLandingDraftStore.getState().drafts).toEqual([]);

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
    });
  });
});

/** A folder the computer remembers from an earlier task. */
function rememberFolder(hostId: string, path: string): void {
  useWorkspaceFoldersStore
    .getState()
    .addResolvedFolders(hostId, [
      { hostId, path, name: path, repoIdentifier: null },
    ]);
}

describe("the project's folders over the computer's remembered ones", () => {
  it("are selected on a project pick", async () => {
    seedProjectWithFolders();
    rememberFolder(HOST_ID, "/work/remembered");
    const draftId = newDraft();
    restoreLandingDraftFolders(draftId, HOST_ID);
    renderStartPage(draftId, null);
    expect(draftFolders(draftId)).toEqual(["/work/remembered"]);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
  });

  it("are not selected once the person changed the draft's folders", async () => {
    seedProjectWithFolders();
    rememberFolder(HOST_ID, "/work/added");
    const draftId = newDraft();
    restoreLandingDraftFolders(draftId, HOST_ID);
    noteProjectFolderListPick(draftId);
    renderStartPage(draftId, null);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/added"]);
  });

  it("are selected on a page that had no draft and showed a remembered folder", async () => {
    seedProjectWithFolders();
    rememberFolder(HOST_ID, "/work/remembered");
    const draftId = nextDraftId();
    renderStartPage(draftId, null);

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
    });
  });

  it("follow the draft to a computer the project has folders on", () => {
    useProjectsStore.setState({
      projects: [
        projectFixture({
          folders: [
            { hostId: HOST_ID, workspacePath: "/a", name: "a", repo: null },
            {
              hostId: OTHER_HOST_ID,
              workspacePath: "/b",
              name: "b",
              repo: null,
            },
          ],
        }),
      ],
    });
    rememberFolder(OTHER_HOST_ID, "/work/elsewhere");
    const draftId = newDraft();
    setLandingDraftProject(draftId, "project-a");
    noteProjectFolderListPick(draftId);

    moveLandingDraftFolders(draftId, OTHER_HOST_ID);

    expect(draftFolders(draftId)).toEqual(["/b"]);
  });

  it("leave the remembered ones on a computer the project has no folder on", () => {
    seedProjectWithFolders();
    rememberFolder(OTHER_HOST_ID, "/work/elsewhere");
    const draftId = newDraft();
    setLandingDraftProject(draftId, "project-a");

    moveLandingDraftFolders(draftId, OTHER_HOST_ID);

    expect(draftFolders(draftId)).toEqual(["/work/elsewhere"]);
  });

  it("are the next project's after No project, the list never changed", async () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    renderStartPage(draftId, null);
    await pickProject("Project A");

    act(() => {
      setLandingDraftProject(draftId, null);
    });
    act(() => {
      setLandingDraftProject(draftId, "project-b");
    });

    expect(draftFolders(draftId)).toEqual(["/work/b"]);
  });

  it("are selected over an untouched list the computer no longer remembers", async () => {
    seedProjectWithFolders();
    rememberFolder(HOST_ID, "/work/earlier");
    const draftId = newDraft();
    restoreLandingDraftFolders(draftId, HOST_ID);
    rememberFolder(HOST_ID, "/work/added-in-another-draft");
    renderStartPage(draftId, null);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
  });

  it("do not take the place of folders the person added that match the last project's", () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    setLandingDraftProject(draftId, "project-a");
    noteProjectFolderListPick(draftId);

    setLandingDraftProject(draftId, "project-b");

    expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
  });

  it("leave the setup script the person saved for a folder", () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    const key = { surface: "landing", hostId: HOST_ID, draftId } as const;
    useWorktreeIntentStagingStore.getState().stageEntry(key, {
      kind: "worktree",
      scripts: null,
      workspacePath: "/work/0",
      repoIdentifier: null,
      isPrimary: true,
      branch: {
        type: "new",
        name: "traycer/kept",
        source: "main",
        carryUncommittedChanges: false,
      },
    });
    useWorktreeIntentStagingStore.getState().stageScripts(key, "/work/0", {
      setup: { default: "make", macos: null, windows: null, linux: null },
      teardown: { default: "", macos: null, windows: null, linux: null },
    });

    setLandingDraftProject(draftId, "project-a");

    expect(readStagedWorktreeIntent(key)?.entries).toHaveLength(1);
  });

  it("are not selected once the person removed every folder", async () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    noteProjectFolderListPick(draftId);
    renderStartPage(draftId, null);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual([]);
  });

  it("leave a list changed before the page had a draft", () => {
    seedProjectWithFolders();
    rememberFolder(HOST_ID, "/work/added");
    const draftId = nextDraftId();
    noteProjectFolderListPick(draftId);
    setLandingDraftProject(draftId, "project-a");
    useLandingDraftStore.getState().createDraftWithId(draftId, null);

    restoreLandingDraftFolders(draftId, HOST_ID);

    expect(draftFolders(draftId)).toEqual(["/work/added"]);
  });

  it("count a folder removed in the picker as the person's choice", () => {
    rememberFolder(HOST_ID, "/work/remembered");
    const draftId = newDraft();
    restoreLandingDraftFolders(draftId, HOST_ID);
    const { result } = renderHook(
      () =>
        useHomeWorkspaceSource(
          { surface: "landing", hostId: HOST_ID, draftId },
          null,
          HOST_ID,
        ),
      {
        wrapper: (props: { readonly children: ReactNode }) => (
          <LandingDraftKeyContext value={draftId}>
            {props.children}
          </LandingDraftKeyContext>
        ),
      },
    );

    act(() => {
      result.current.removeFolder("/work/remembered");
    });

    expect(
      useLandingDraftStore.getState().drafts.find((d) => d.id === draftId)
        ?.projectBinding?.picked.folderList,
    ).toBe(true);
  });
});

describe("a project folder sent before the picker chose for it", () => {
  it("still starts in a new worktree from the repository's main branch", async () => {
    seedProjectWithFolders();
    const draftId = newDraft();
    setLandingDraftProject(draftId, "project-a");
    renderStartPage(draftId, null);
    const paths = ["/work/0", "/work/1"];
    computer.holdSummaries(
      paths,
      paths.map((path) => ({
        workspacePath: path,
        isGitRepo: true,
        repoIdentifier: null,
        mainBranch: "development",
        worktrees: [
          {
            worktreePath: path,
            branch: "feature/checked-out",
            head: null,
            isMain: true,
            isLocked: false,
          },
        ],
        scripts: null,
        repoBranchPrefix: { status: "absent" },
        resolvedAt: 1,
        presence: "present",
      })),
    );

    write(doc(["Start"]));
    startTerminalAgent();

    await waitFor(() => {
      expect(createTerminalAgent).toHaveBeenCalled();
    });
    const sources = valueAt(createTerminalAgent.mock.calls[0][0], [
      "worktreeIntent",
      "entries",
    ]);
    expect(sources).toMatchObject([
      { kind: "worktree", branch: { source: "development" } },
      { kind: "worktree", branch: { source: "development" } },
    ]);
  });

  it("takes the main branch where the saved worktree is gone", async () => {
    seedProjectWithFolders();
    const [project] = useProjectsStore.getState().projects;
    const [own] = project.folders;
    useProjectsStore.setState({
      projects: [
        {
          ...project,
          defaults: {
            harnessId: null,
            model: null,
            reasoningEffort: null,
            permissionMode: null,
            worktreeByFolderKey: {
              [projectFolderKey(own.hostId, "/work/0")]: {
                kind: "import",
                workspacePath: "/work/0",
                repoIdentifier: null,
                isPrimary: true,
                worktreePath: "/trees/gone",
              },
            },
          },
        },
      ],
    });
    const draftId = newDraft();
    setLandingDraftProject(draftId, "project-a");
    renderStartPage(draftId, null);
    const paths = ["/work/0", "/work/1"];
    computer.holdSummaries(
      paths,
      paths.map((path) => ({
        workspacePath: path,
        isGitRepo: true,
        repoIdentifier: null,
        mainBranch: "development",
        worktrees: [
          {
            worktreePath: path,
            branch: "feature/checked-out",
            head: null,
            isMain: true,
            isLocked: false,
          },
        ],
        scripts: null,
        repoBranchPrefix: { status: "absent" },
        resolvedAt: 1,
        presence: "present",
      })),
    );

    write(doc(["Start"]));
    startTerminalAgent();

    await waitFor(() => {
      expect(createTerminalAgent).toHaveBeenCalled();
    });
    const sources = valueAt(createTerminalAgent.mock.calls[0][0], [
      "worktreeIntent",
      "entries",
    ]);
    expect(sources).toMatchObject([
      { kind: "worktree", branch: { source: "development" } },
      { kind: "worktree", branch: { source: "development" } },
    ]);
  });
});

describe("what the person picked before picking the project", () => {
  it("keeps their model, and takes the project's permission mode", async () => {
    seedProject(CODEX_DEFAULTS);
    const draftId = newDraft();
    renderStartPage(draftId, null);
    act(() => {
      toolbar()
        .getState()
        .applyComposerSelection({
          selection: {
            harnessId: "codex",
            modelSlug: "gpt-older",
            profileId: null,
          },
          reasoning: "medium",
          serviceTier: "",
        });
    });

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        model: "gpt-older",
        permissionMode: "full_access",
      });
    });
    expectShownModel("codex", "gpt-older");
  });

  it("keeps their permission mode, and takes the project's model", async () => {
    seedProject(CODEX_DEFAULTS);
    const draftId = newDraft();
    renderStartPage(draftId, null);
    act(() => {
      // The mode the composer already shows, chosen on purpose.
      toolbar().getState().setPermission("supervised");
    });

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        model: "gpt-6-astra",
        permissionMode: "supervised",
      });
    });
  });
});

describe("leaving a project's values", () => {
  it("goes back to the person's model for a project that names none, which stays their last used after a send", async () => {
    useProjectsStore.setState({
      projects: [
        projectFixture({ defaults: CODEX_DEFAULTS }),
        projectFixture({
          id: "project-b",
          name: "Project B",
          defaults: { ...CODEX_DEFAULTS, harnessId: null, model: null },
        }),
      ],
    });
    const draftId = await applyProjectA();

    await pickProject("Project B");

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        harnessId: "claude",
        model: "sonnet-5.5",
        permissionMode: "full_access",
      });
    });
    expectShownModel("claude", "sonnet-5.5");
    await sendTask();
    expect(lastUsed()).toEqual(USUAL);
  });

  it("reverts what the project wrote on 'No project' and keeps what the person changed", async () => {
    seedProject(CODEX_DEFAULTS);
    const draftId = await applyProjectA();
    act(() => {
      toolbar().getState().setReasoning("low");
    });
    // Another task has used a different effort since.
    act(() => {
      useComposerRunSettingsStore
        .getState()
        .setGlobalRunSettings(
          HOST_ID,
          { ...USUAL, reasoningEffort: "high" },
          Date.now() + 1,
        );
    });

    await pickProject("No project");

    expect(draftSettings(draftId)).toMatchObject({
      harnessId: "claude",
      model: "sonnet-5.5",
      permissionMode: "supervised",
      reasoningEffort: "low",
    });
  });

  it("remembers only the field the person changed on a project draft", async () => {
    seedProject(CODEX_DEFAULTS);
    await applyProjectA();

    act(() => {
      toolbar().getState().setReasoning("low");
    });

    expect(lastUsed()).toEqual({ ...USUAL, reasoningEffort: "low" });
  });

  it("still keeps them out of last used after the draft is restored from storage", async () => {
    seedProject(CODEX_DEFAULTS);
    const draftId = await applyProjectA();
    const stored: unknown = JSON.parse(
      JSON.stringify({ drafts: useLandingDraftStore.getState().drafts }),
    );
    cleanup();
    const { merge } = useLandingDraftStore.persist.getOptions();
    if (merge === undefined) throw new Error("expected a merge");
    useLandingDraftStore.setState(
      merge(stored, { ...useLandingDraftStore.getState(), drafts: [] }),
    );

    renderStartPage(draftId, null);
    await waitFor(() => {
      expectShownModel("codex", "gpt-6-astra");
    });
    await sendTask();

    expect(lastUsed()).toEqual(USUAL);
  });
});

describe("project defaults the computer is slow or unable to answer for", () => {
  it("do not write over a pick made while the agents are being read", () => {
    computer.setHarnessRead("pending");
    seedProject(CODEX_DEFAULTS);
    const draftId = renderProjectDraft();
    expect(queuedFor(draftId)).toBe("project-a");

    act(() => {
      toolbar().getState().setReasoning("high");
    });
    act(() => {
      computer.setHarnessRead("success");
    });

    expect(queuedFor(draftId)).toBeUndefined();
    expect(draftSettings(draftId)).toMatchObject({
      harnessId: "claude",
      model: "sonnet-5.5",
    });
  });

  it("are dropped with a line when the read fails, and a later success applies nothing", async () => {
    computer.setHarnessRead("error");
    seedProject(CODEX_DEFAULTS);
    const draftId = renderProjectDraft();
    await screen.findByText(UNREAD_LINE);
    expect(queuedFor(draftId)).toBeUndefined();

    act(() => {
      computer.setHarnessRead("success");
    });

    expect(draftSettings(draftId)).toEqual(USUAL);
    expect(screen.getByText(UNREAD_LINE)).toBeDefined();
  });

  it("are read again on the computer the draft moves to, clearing the line", async () => {
    computer.setCodexAvailable(false);
    seedProject(CODEX_DEFAULTS);
    const draftId = renderProjectDraft();
    await screen.findByText(UNAVAILABLE_LINE);

    act(() => {
      computer.setCodexAvailable(true);
      computer.moveComposerTo(OTHER_HOST_ID);
    });

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
    });
    expect(screen.queryByText(UNAVAILABLE_LINE)).toBeNull();
  });
});
