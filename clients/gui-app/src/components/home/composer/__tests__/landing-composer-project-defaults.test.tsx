/**
 * A project's defaults on a new task, through the real composer, toolbar store,
 * draft store and send actions; the catalog and the create request are the
 * harness's.
 */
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
  HOST_ID,
  EMPTY_TERMINAL,
  LANDING_SURFACE,
  clickComposerSend,
  payloadAt,
  prepareComposerContent,
  setHarnessRead,
  sharedComposerMocks,
  toolbar,
} from "./landing-composer-real-actions-harness";
import {
  APPLIED_CODEX,
  CODEX_DEFAULTS,
  draftSettings,
  expectShownModel,
  lastUsed,
  pickProject,
  queuedFor,
  renderWithQueries,
} from "./project-defaults.fixture";
import { StartPage } from "./project-start-page.fixture";
import { mountTestSelectionAuthority } from "@/lib/host/test-support/selection-authority-fixture";
import {
  folderFixtures,
  projectFixture,
} from "@/lib/projects/__tests__/project-fixtures";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { useSurfaceHostSelectionStore } from "@/stores/host/surface-host-selection-store";
import {
  moveLandingDraftFolders,
  noteProjectFolderListPick,
  restoreLandingDraftFolders,
  setLandingDraftProject,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import { LandingDraftKeyContext } from "@/components/home/composer/landing-draft-key-context";
import { useHomeWorkspaceSource } from "@/components/home/host-workspace-selector/use-home-workspace-source";
import {
  readStagedWorktreeIntent,
  useWorktreeIntentStagingStore,
} from "@/stores/worktree/worktree-intent-staging-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useWorkspaceFoldersStore } from "@/stores/workspace/workspace-folders-store";

const UNAVAILABLE_LINE = /default model isn't available/;
const UNREAD_LINE = /defaults couldn't be applied/;

const { host, createEpic } = sharedComposerMocks();

/** A new id each time: a deleted draft's id is retired and is not drawn again. */
let draftCount = 0;

function nextDraftId(): string {
  draftCount += 1;
  return `defaults-draft-${String(draftCount)}`;
}

function seedProject(defaults: ProjectTaskDefaults): void {
  useProjectsStore.setState({ projects: [projectFixture({ defaults })] });
}

/** A draft already in the project when its page is drawn. */
function renderProjectDraft(): string {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  setLandingDraftProject(draftId, "project-a");
  renderWithQueries(<StartPage pageDraftId={draftId} />);
  return draftId;
}

/**
 * Project A holds two folders on the computer serving the window, Project B
 * another one.
 */
function seedProjectWithFolders(): void {
  mountTestSelectionAuthority({
    hosts: [
      {
        hostId: HOST_ID,
        kind: "local",
        teamOwned: false,
        route: "relay" as const,
      },
    ],
    localHostId: HOST_ID,
    readyComputers: [HOST_ID],
  });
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

beforeEach(() => {
  useLandingDraftStore.setState({ unmintedProjectBindings: {} });
  useWorkspaceFoldersStore.setState({ byHost: {} });
  useLandingProjectStore.setState({
    awaitingFoldersByDraftId: {},
    filingByEpicId: {},
    queuedDefaultsByDraftId: {},
    noticeByDraftId: {},
  });
});

afterEach(() => {
  useProjectsStore.setState({ projects: [] });
});

describe("a new task in a project with defaults", () => {
  it("starts with the project's model, effort and permission mode, on the draft only", async () => {
    host.codexAvailable = true;
    seedProject(CODEX_DEFAULTS);

    const draftId = renderProjectDraft();

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
    });
    await waitFor(() => {
      expect(toolbar().getState().selection).toMatchObject({
        harnessId: "codex",
        modelSlug: "gpt-6-astra",
      });
    });
    expect(queuedFor(draftId)).toBeUndefined();
    expect(screen.queryByText(UNAVAILABLE_LINE)).toBeNull();
    expect(lastUsed()).toEqual(EMPTY_TERMINAL);
    expect(
      useComposerHarnessMemoryStore
        .getState()
        .resolveHarnessSwitch(HOST_ID, "codex").modelSlug,
    ).toBe("");
  });

  it("does the same when the project is picked on a page with no draft yet", async () => {
    host.codexAvailable = true;
    seedProject(CODEX_DEFAULTS);
    const draftId = nextDraftId();
    renderWithQueries(<StartPage pageDraftId={draftId} />);
    expect(useLandingDraftStore.getState().drafts).toEqual([]);

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
    });
    expect(lastUsed()).toEqual(EMPTY_TERMINAL);
  });

  it.each([
    { missing: "agent", codexAvailable: false, model: "gpt-6-astra" },
    { missing: "model", codexAvailable: true, model: "gpt-gone" },
  ])(
    "keeps the usual choice and says so when the $missing is not available, until the person picks",
    async ({ codexAvailable, model }) => {
      host.codexAvailable = codexAvailable;
      seedProject({ ...CODEX_DEFAULTS, model, permissionMode: null });

      const draftId = renderProjectDraft();

      await screen.findByText(UNAVAILABLE_LINE);
      expect(toolbar().getState().selection).toMatchObject({
        harnessId: "claude",
        modelSlug: "sonnet-5.5",
      });
      expect(draftSettings(draftId)).toEqual(EMPTY_TERMINAL);

      act(() => {
        toolbar().getState().setReasoning("high");
      });
      expect(screen.queryByText(UNAVAILABLE_LINE)).toBeNull();

      cleanup();
      renderWithQueries(<StartPage pageDraftId={draftId} />);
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

    await prepareComposerContent();
    await clickComposerSend();
    await waitFor(() => {
      expect(createEpic).toHaveBeenCalledTimes(1);
    });

    const epicId = payloadAt(createEpic.mock.calls[0]?.[0], ["epic", "id"]);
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
    expect(lastUsed()).toEqual(EMPTY_TERMINAL);
  });

  it("changes nothing on a draft with no project", () => {
    host.codexAvailable = true;
    seedProject(CODEX_DEFAULTS);
    const draftId = nextDraftId();
    useLandingDraftStore.getState().createDraftWithId(draftId, null);

    renderWithQueries(<StartPage pageDraftId={draftId} />);

    expect(queuedFor(draftId)).toBeUndefined();
    expect(draftSettings(draftId)).toEqual(EMPTY_TERMINAL);
    expect(toolbar().getState().selection).toMatchObject({
      harnessId: "claude",
      modelSlug: "sonnet-5.5",
    });
  });
});

describe("the agent's remembered model on a project draft", () => {
  it("is not replaced by the project's model when the person changes the permission mode", async () => {
    host.codexAvailable = true;
    useComposerHarnessMemoryStore.getState().recordModelSelection(HOST_ID, {
      ...EMPTY_TERMINAL,
      harnessId: "codex",
      model: "gpt-older",
    });
    seedProject({ ...CODEX_DEFAULTS, permissionMode: null });
    const draftId = renderProjectDraft();
    await waitFor(() => {
      expect(toolbar().getState().selection.modelSlug).toBe("gpt-6-astra");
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
    expect(
      useComposerHarnessMemoryStore
        .getState()
        .resolveHarnessSwitch(HOST_ID, "codex").modelSlug,
    ).toBe("gpt-older");
  });
});

describe("the project's folders on a chip pick", () => {
  it("are selected on a draft with none", async () => {
    seedProjectWithFolders();
    const draftId = nextDraftId();
    useLandingDraftStore.getState().createDraftWithId(draftId, null);
    renderWithQueries(<StartPage pageDraftId={draftId} />);
    expect(draftFolders(draftId)).toEqual([]);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
  });

  it("are not selected on a draft that has folders", async () => {
    seedProjectWithFolders();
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
    renderWithQueries(<StartPage pageDraftId={draftId} />);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/own"]);
  });

  it.each([
    { pick: "Project B", after: "the person added a folder", added: true },
    { pick: "No project", after: "picking the first one", added: false },
  ])("stay when $pick is picked after $after", async ({ pick, added }) => {
    seedProjectWithFolders();
    const draftId = nextDraftId();
    useLandingDraftStore.getState().createDraftWithId(draftId, null);
    renderWithQueries(<StartPage pageDraftId={draftId} />);
    await pickProject("Project A");
    if (added) {
      act(() => {
        useLandingDraftStore.getState().addDraftResolvedFolders(draftId, [
          {
            hostId: HOST_ID,
            path: "/work/own",
            name: "own",
            repoIdentifier: null,
          },
        ]);
        noteProjectFolderListPick(draftId);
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
    renderWithQueries(<StartPage pageDraftId={draftId} />);
    expect(useLandingDraftStore.getState().drafts).toEqual([]);

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftFolders(draftId)).toEqual(["/work/0", "/work/1"]);
    });
  });
});

/** The project's own model on the draft, with nothing of the person's yet. */
async function applyProjectA(): Promise<string> {
  host.codexAvailable = true;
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
  await prepareComposerContent();
  await clickComposerSend();
  await waitFor(() => {
    expect(createEpic).toHaveBeenCalledTimes(1);
  });
}

const OTHER_HOST_ID = "other-host";

function newDraft(): string {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  return draftId;
}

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
    renderWithQueries(<StartPage pageDraftId={draftId} />);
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
    renderWithQueries(<StartPage pageDraftId={draftId} />);

    await pickProject("Project A");

    expect(draftFolders(draftId)).toEqual(["/work/added"]);
  });

  it("are selected on a page that had no draft and showed a remembered folder", async () => {
    seedProjectWithFolders();
    rememberFolder(HOST_ID, "/work/remembered");
    const draftId = nextDraftId();
    renderWithQueries(<StartPage pageDraftId={draftId} />);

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
    renderWithQueries(<StartPage pageDraftId={draftId} />);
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
    renderWithQueries(<StartPage pageDraftId={draftId} />);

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
    renderWithQueries(<StartPage pageDraftId={draftId} />);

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
          null,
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
    expect(lastUsed()).toEqual(EMPTY_TERMINAL);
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
          { ...EMPTY_TERMINAL, reasoningEffort: "high" },
          Date.now() + 1,
        );
    });

    await pickProject("No project");

    expect(draftSettings(draftId)).toMatchObject({
      harnessId: "claude",
      model: "sonnet-5.5",
      reasoningEffort: "low",
      permissionMode: "supervised",
    });
  });

  it("remembers only the field the person changed on a project draft", async () => {
    useComposerRunSettingsStore
      .getState()
      .setGlobalRunSettings(
        HOST_ID,
        { ...EMPTY_TERMINAL, reasoningEffort: "high" },
        2,
      );
    seedProject(CODEX_DEFAULTS);
    await applyProjectA();

    act(() => {
      toolbar().getState().setReasoning("low");
    });

    expect(lastUsed()).toEqual(EMPTY_TERMINAL);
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
      merge(stored, {
        ...useLandingDraftStore.getState(),
        drafts: [],
      }),
    );

    renderWithQueries(<StartPage pageDraftId={draftId} />);
    await waitFor(() => {
      expectShownModel("codex", "gpt-6-astra");
    });
    await sendTask();

    expect(lastUsed()).toEqual(EMPTY_TERMINAL);
  });
});

describe("project defaults the computer is slow or unable to answer for", () => {
  it("do not write over a pick made while the agents are being read", () => {
    setHarnessRead("pending");
    seedProject(CODEX_DEFAULTS);
    const draftId = renderProjectDraft();
    expect(queuedFor(draftId)).toBe("project-a");

    act(() => {
      toolbar().getState().setReasoning("high");
    });
    act(() => {
      setHarnessRead("success");
    });

    expect(queuedFor(draftId)).toBeUndefined();
    expect(draftSettings(draftId)).toMatchObject({
      harnessId: "claude",
      model: "sonnet-5.5",
    });
  });

  it("are dropped with a line when the read fails, and a later success applies nothing", async () => {
    setHarnessRead("error");
    seedProject(CODEX_DEFAULTS);
    const draftId = nextDraftId();
    useLandingDraftStore.getState().createDraftWithId(draftId, null);
    setLandingDraftProject(draftId, "project-a");
    renderWithQueries(<StartPage pageDraftId={draftId} />);
    await screen.findByText(UNREAD_LINE);
    expect(queuedFor(draftId)).toBeUndefined();

    act(() => {
      setHarnessRead("success");
    });

    expect(draftSettings(draftId)).toEqual(EMPTY_TERMINAL);
    expect(screen.getByText(UNREAD_LINE)).toBeDefined();
  });

  it("are read again on the computer the draft moves to, clearing the line", async () => {
    seedProject(CODEX_DEFAULTS);
    const draftId = renderProjectDraft();
    await screen.findByText(UNAVAILABLE_LINE);

    host.codexAvailable = true;
    act(() => {
      useSurfaceHostSelectionStore
        .getState()
        .setSelection(LANDING_SURFACE, "host-b");
    });

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
    });
    expect(screen.queryByText(UNAVAILABLE_LINE)).toBeNull();
  });
});
