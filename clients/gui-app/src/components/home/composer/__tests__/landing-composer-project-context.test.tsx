// Install the composer mocks before loading the editor and draft stores.
import {
  editorDocument,
  mocks,
  render,
  waitForEditorReady,
} from "./landing-composer-lifecycle-support";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  recordNegotiatedHostManifest,
  resetNegotiatedManifests,
} from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import { ProjectsRow } from "@/components/home/projects-row";
import {
  LandingProjectNotice,
  LandingProjectPicker,
} from "@/components/home/composer/landing-project-picker";
import { CreateProjectDialog } from "@/components/projects/create-project-dialog";
import { DeleteProjectDialog } from "@/components/projects/delete-project-dialog";
import { ProjectNewTaskHost } from "@/components/projects/project-new-task-host";
import {
  markOpenedDraftAsNewTask,
  reusableNewTask,
} from "@/components/task-bots/intro-drafts";
import { putOnlyRequester } from "@/lib/composer/__tests__/file-attachment-fixtures";
import {
  attachedFileIds,
  attachedFileNames,
} from "@/lib/composer/__tests__/file-drop-fixtures";
import { pickComposerHost } from "@/lib/composer/composer-host-snapshot";
import { bytesToBase64 } from "@/lib/composer/image-base64";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  installHostDirectoryRows,
  resetHostDirectoryRows,
  sandboxHostEntry,
} from "@/lib/sandboxes/__tests__/sandbox-host-directory-fixture";
import { buildProjectContextFile } from "@/lib/projects/project-context-file";
import type { Project, ProjectFolder } from "@/lib/projects/project-model";
import { useAuthStore } from "@/stores/auth/auth-store";
import { draftRuntimeRegistry } from "@/stores/home/draft-runtime-registry";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
  type LandingDraftTab,
} from "@/stores/home/landing-draft-store";
import {
  setLandingDraftProject,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import { useSurfaceHostSelectionStore } from "@/stores/host/surface-host-selection-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { LandingComposer } from "../landing-composer";

const CONTEXT_FILE = "project-context.md";
const UNSUPPORTED_LINE = /can't be sent to this computer/;

const PROJECT_A = projectFixture({ instructions: "Use pnpm." });
const PROJECT_B = projectFixture({
  id: "project-b",
  name: "Project B",
  instructions: "Use bun.",
});

function recordPutBlobMinor(minor: number): void {
  recordNegotiatedHostManifest("host-test", {
    "drafts.putBlob": { major: 1, minor },
  });
}

/** The bytes a `drafts.putBlob` of `project`'s context file carries. */
function contextUpload(project: Project): object {
  const file = buildProjectContextFile(project);
  if (file === null) throw new Error("expected a context file");
  return {
    kind: "file",
    fileName: CONTEXT_FILE,
    mediaType: "text/markdown",
    bytesBase64: bytesToBase64(new TextEncoder().encode(file.text)),
  };
}

function draftFor(projectId: string): string {
  const draftId = useLandingDraftStore.getState().createDraft(null);
  setLandingDraftProject(draftId, projectId);
  return draftId;
}

/** The composer with the project chip and line its surface draws beside it. */
function renderDraft(draftId: string): void {
  render(
    <>
      <LandingComposer
        draftId={draftId}
        pendingCreateId={null}
        initialSettings={null}
        workspaceControls={() => null}
      />
      <LandingProjectPicker draftId={draftId} disabled={false} />
      <LandingProjectNotice draftId={draftId} />
    </>,
  );
}

function bindingOf(draftId: string) {
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId);
}

function draftRow(draftId: string): LandingDraftTab {
  const draft = useLandingDraftStore
    .getState()
    .drafts.find((entry) => entry.id === draftId);
  if (draft === undefined) throw new Error("expected the draft");
  return draft;
}

/**
 * Counts the files inserted through any editor handle, and has the first
 * `refused` of them turned away, as by an editor replaced while the file was
 * being read.
 */
function watchFileInsertions(refused: number): {
  readonly attempts: () => number;
} {
  let attempts = 0;
  let current = mocks.capturedHandle.current;
  Object.defineProperty(mocks.capturedHandle, "current", {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (handle: typeof current) => {
      current = handle;
      if (handle === null) return;
      const insert = handle.insertFileAttachment;
      Object.assign(handle, {
        insertFileAttachment: (attrs: Parameters<typeof insert>[0]) => {
          attempts += 1;
          return attempts > refused && insert(attrs);
        },
      });
    },
  });
  onTestFinished(() => {
    Object.defineProperty(mocks.capturedHandle, "current", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: null,
    });
  });
  return { attempts: () => attempts };
}

/** Holds the reading of attached files until released. */
function holdFileReads(): {
  readonly reads: () => number;
  readonly release: () => void;
} {
  // oxlint-disable-next-line typescript/unbound-method -- called back with the blob as `this` below
  const read = Blob.prototype.arrayBuffer;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spy = vi
    .spyOn(Blob.prototype, "arrayBuffer")
    .mockImplementation(function (this: Blob) {
      return gate.then(() => read.call(this));
    });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return { reads: () => spy.mock.calls.length, release };
}

async function pickProject(name: string): Promise<void> {
  await userEvent.click(screen.getByTestId("landing-project-chip"));
  await userEvent.click(await screen.findByRole("menuitemradio", { name }));
}

/** Attached and stored: the upload is over and the node is in the editor. */
async function waitForAttached(uploads: number): Promise<void> {
  await waitFor(() => {
    expect(mocks.putBlob).toHaveBeenCalledTimes(uploads);
    expect(attachedFileNames(editorDocument())).toEqual([CONTEXT_FILE]);
  });
}

beforeEach(() => {
  resetNegotiatedManifests();
  useAuthStore.setState({
    status: "signed-in",
    profile: { userId: "user-a", userName: "user-a", email: "" },
    contextMetadata: { userId: "user-a", username: "user-a" },
  });
  useProjectsStore.setState({ projects: [PROJECT_A, PROJECT_B] });
  useLandingProjectStore.setState({ filingByEpicId: {} });
  mocks.localHostId = "host-test";
  mocks.placementClient = putOnlyRequester(mocks.putBlob);
  mocks.putBlob.mockResolvedValue({ ok: true });
  // The person's own computer: a file picked for it is uploaded as it attaches.
  const ownComputer = {
    ...sandboxHostEntry("host-test", null),
    sandbox: null,
    owner: { kind: "user" as const, id: "user-a" },
  };
  installHostDirectoryRows([ownComputer]);
});

afterEach(() => {
  cleanup();
  resetHostDirectoryRows();
  resetNegotiatedManifests();
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ createDialog: null, page: null });
  useLandingProjectStore.setState({ filingByEpicId: {} });
  useAuthStore.setState({
    status: "signed-out",
    profile: null,
    contextMetadata: null,
  });
});

describe("the project's context file on a new task", () => {
  it("is attached once, swapped when the project changes, and taken out with no project", async () => {
    recordPutBlobMinor(2);
    renderDraft(draftFor("project-a"));
    await waitForEditorReady();
    await waitForAttached(1);
    expect(mocks.putBlob.mock.calls[0][1]).toMatchObject(
      contextUpload(PROJECT_A),
    );

    // A change to the project that is already attached attaches nothing more.
    act(() => {
      useProjectsStore.setState({
        projects: [{ ...PROJECT_A, updatedAt: 2 }, PROJECT_B],
      });
    });
    expect(attachedFileNames(editorDocument())).toEqual([CONTEXT_FILE]);

    await pickProject("Project B");
    await waitForAttached(2);
    expect(mocks.putBlob.mock.calls[1][1]).toMatchObject(
      contextUpload(PROJECT_B),
    );

    await pickProject("No project");
    await waitFor(() => {
      expect(attachedFileNames(editorDocument())).toEqual([]);
    });
    expect(mocks.putBlob).toHaveBeenCalledTimes(2);
  });

  it("is not attached again once the person removed it, on a re-pick or a remount", async () => {
    recordPutBlobMinor(2);
    const draftId = draftFor("project-a");
    renderDraft(draftId);
    await waitForEditorReady();
    await waitForAttached(1);
    const nodeId = attachedFileIds(editorDocument())[0];
    act(() => {
      mocks.capturedHandle.current?.settleFileAttachment(nodeId, {
        kind: "remove",
      });
    });
    expect(attachedFileNames(editorDocument())).toEqual([]);

    await pickProject("Project A");
    expect(attachedFileNames(editorDocument())).toEqual([]);

    act(() => {
      draftRuntimeRegistry.flush(draftId);
    });
    cleanup();
    renderDraft(draftId);
    await waitForEditorReady();
    expect(attachedFileNames(editorDocument())).toEqual([]);
    expect(mocks.putBlob).toHaveBeenCalledTimes(1);
  });

  it("is not attached to a computer below drafts.putBlob 1.2, which the line says, until it is updated", async () => {
    recordPutBlobMinor(1);
    const draftId = draftFor("project-a");
    renderDraft(draftId);
    await waitForEditorReady();

    expect(screen.getByText(UNSUPPORTED_LINE)).toBeTruthy();
    expect(attachedFileNames(editorDocument())).toEqual([]);
    expect(mocks.putBlob).not.toHaveBeenCalled();
    expect(bindingOf(draftId)).toMatchObject({
      projectId: "project-a",
      context: null,
    });

    act(() => {
      recordPutBlobMinor(2);
    });
    await waitForAttached(1);
    expect(screen.queryByText(UNSUPPORTED_LINE)).toBeNull();
  });

  it("alone leaves the draft empty: nothing to send, and a New task takes it again", async () => {
    recordPutBlobMinor(2);
    const draftId = draftFor("project-a");
    markOpenedDraftAsNewTask(draftId);
    renderDraft(draftId);
    await waitForEditorReady();
    await waitForAttached(1);
    act(() => {
      draftRuntimeRegistry.flush(draftId);
    });

    expect(attachedFileNames(draftRow(draftId).content)).toEqual([
      CONTEXT_FILE,
    ]);
    expect(screen.getByTestId("lifecycle-can-submit").textContent).toBe(
      "false",
    );
    await waitFor(() => {
      expect(reusableNewTask(draftRow(draftId))).toBe(true);
    });

    await userEvent.type(
      screen.getByRole("textbox", {
        name: "Ask Traycer anything. @ mention for context",
      }),
      "ship it",
    );
    await waitFor(() => {
      expect(screen.getByTestId("lifecycle-can-submit").textContent).toBe(
        "true",
      );
    });
  });

  it("is not recorded when its insertion is dropped, and a new editor attaches it", async () => {
    recordPutBlobMinor(2);
    const drops = watchFileInsertions(1);
    const draftId = draftFor("project-a");
    renderDraft(draftId);
    await waitForEditorReady();
    await waitFor(() => {
      expect(drops.attempts()).toBe(1);
    });
    expect(attachedFileNames(editorDocument())).toEqual([]);
    expect(bindingOf(draftId)?.context).toBeNull();

    cleanup();
    renderDraft(draftId);
    await waitForEditorReady();
    await waitFor(() => {
      expect(bindingOf(draftId)?.context?.projectId).toBe("project-a");
    });
    expect(attachedFileNames(editorDocument())).toEqual([CONTEXT_FILE]);
  });

  it("is asked for again, after a dropped insertion, once the project is left and picked again", async () => {
    recordPutBlobMinor(2);
    const inserts = watchFileInsertions(1);
    const draftId = draftFor("project-a");
    renderDraft(draftId);
    await waitForEditorReady();
    await waitFor(() => {
      expect(inserts.attempts()).toBe(1);
    });

    await pickProject("No project");
    await pickProject("Project A");

    await waitFor(() => {
      expect(bindingOf(draftId)?.context?.projectId).toBe("project-a");
    });
    expect(attachedFileNames(editorDocument())).toEqual([CONTEXT_FILE]);
    expect(inserts.attempts()).toBe(2);
  });

  it("is taken out when it lands after No project was picked", async () => {
    recordPutBlobMinor(2);
    const inserts = watchFileInsertions(0);
    const files = holdFileReads();
    const draftId = draftFor("project-a");
    renderDraft(draftId);
    await waitForEditorReady();
    await waitFor(() => {
      expect(files.reads()).toBeGreaterThan(0);
    });

    await pickProject("No project");
    act(() => {
      files.release();
    });

    await waitFor(() => {
      expect(inserts.attempts()).toBe(1);
    });
    await waitFor(() => {
      expect(attachedFileNames(editorDocument())).toEqual([]);
    });
    expect(bindingOf(draftId)).toBeNull();
  });

  it("stays, with its binding, while the project list is reset and loaded again", async () => {
    recordPutBlobMinor(2);
    const draftId = draftFor("project-a");
    render(<ProjectNewTaskHost />);
    renderDraft(draftId);
    await waitForEditorReady();
    await waitForAttached(1);
    await waitFor(() => {
      expect(bindingOf(draftId)?.context?.projectId).toBe("project-a");
    });

    act(() => {
      useProjectsStore.setState({ projects: [] });
    });
    expect(bindingOf(draftId)?.projectId).toBe("project-a");
    expect(attachedFileNames(editorDocument())).toEqual([CONTEXT_FILE]);
    expect(screen.getByTestId("landing-project-chip").textContent).toBe(
      "No project",
    );

    act(() => {
      useProjectsStore.setState({ projects: [PROJECT_A, PROJECT_B] });
    });
    expect(bindingOf(draftId)?.projectId).toBe("project-a");
    expect(attachedFileNames(editorDocument())).toEqual([CONTEXT_FILE]);
    expect(mocks.putBlob).toHaveBeenCalledTimes(1);
  });

  it("is taken out when the last project is deleted", async () => {
    recordPutBlobMinor(2);
    useProjectsStore.setState({ projects: [PROJECT_A] });
    const draftId = draftFor("project-a");
    render(<ProjectNewTaskHost />);
    renderDraft(draftId);
    await waitForEditorReady();
    await waitForAttached(1);
    await waitFor(() => {
      expect(bindingOf(draftId)?.context?.projectId).toBe("project-a");
    });

    render(<DeleteProjectDialog project={PROJECT_A} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(attachedFileNames(editorDocument())).toEqual([]);
    });
    expect(bindingOf(draftId)?.projectId ?? null).toBeNull();
  });

  it("leaves the person's own file of the same name when the project changes", async () => {
    recordPutBlobMinor(2);
    const draftId = draftFor("project-a");
    renderDraft(draftId);
    await waitForEditorReady();
    await waitForAttached(1);
    act(() => {
      mocks.capturedHandle.current?.insertFileAttachment({
        id: "own-file",
        hash: "own-hash",
        fileName: CONTEXT_FILE,
        mediaType: "text/markdown",
        size: 3,
        uploadState: null,
      });
    });

    await pickProject("Project B");
    await waitFor(() => {
      expect(mocks.putBlob).toHaveBeenCalledTimes(2);
      expect(bindingOf(draftId)?.context?.projectId).toBe("project-b");
    });
    expect(attachedFileIds(editorDocument())).toContain("own-file");
    expect(attachedFileIds(editorDocument())).toHaveLength(2);

    await pickProject("No project");
    await waitFor(() => {
      expect(attachedFileIds(editorDocument())).toEqual(["own-file"]);
    });
  });

  it.each([
    { change: "deleted", left: [PROJECT_B] },
    { change: "archived", left: [{ ...PROJECT_A, archived: true }, PROJECT_B] },
  ])("is taken out when its project is $change", async ({ left }) => {
    recordPutBlobMinor(2);
    const draftId = draftFor("project-a");
    render(<ProjectNewTaskHost />);
    renderDraft(draftId);
    await waitForEditorReady();
    await waitForAttached(1);
    await waitFor(() => {
      expect(bindingOf(draftId)?.context?.projectId).toBe("project-a");
    });

    act(() => {
      useProjectsStore.setState({ projects: left });
    });

    await waitFor(() => {
      expect(attachedFileNames(editorDocument())).toEqual([]);
    });
    expect(bindingOf(draftId)?.projectId ?? null).toBeNull();
  });
});

describe("New project from the project chip", () => {
  it("puts the draft in the new project and opens no project page", async () => {
    const draftId = useLandingDraftStore.getState().createDraft(null);
    render(<LandingProjectPicker draftId={draftId} disabled={false} />);
    await userEvent.click(screen.getByTestId("landing-project-chip"));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "New project…" }),
    );
    expect(useProjectSurfaceStore.getState().createDialog).toEqual({
      fileTaskId: null,
      fileTaskTitle: null,
      bindDraftId: draftId,
    });
    render(<CreateProjectDialog fileTaskId={null} fileTaskTitle={null} />);

    await userEvent.type(
      screen.getByRole("textbox", { name: "Name" }),
      "Billing",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Create project" }),
    );

    const created = useProjectsStore
      .getState()
      .projects.find((project) => project.name === "Billing");
    expect(created).toBeDefined();
    expect(bindingOf(draftId)?.projectId).toBe(created?.id);
    expect(useProjectSurfaceStore.getState().page).toBeNull();
  });
});

function folder(
  hostId: string,
  workspacePath: string,
  repo: string | null,
): ProjectFolder {
  return {
    hostId,
    workspacePath,
    name: workspacePath,
    repo: repo === null ? null : { owner: "acme", repo },
  };
}

/** A draft holding `/work/web`, a checkout of `acme/web`, on this computer. */
function draftWithFolder(): string {
  const draftId = useLandingDraftStore.getState().createDraft(null);
  useLandingDraftStore.getState().addDraftResolvedFolders(draftId, [
    {
      hostId: "host-test",
      path: "/work/web",
      name: "web",
      repoIdentifier: { owner: "acme", repo: "web" },
    },
  ]);
  return draftId;
}

const SAME_PATH = folder("host-test", "/work/web", null);
const SAME_REPO = folder("host-other", "/srv/checkout", "web");
const PATH_ELSEWHERE = folder("host-other", "/work/web", null);

describe("a project's + on the start page", () => {
  it("puts the task being written in the project, and opens no other", async () => {
    recordPutBlobMinor(2);
    pickComposerHost("host-test");
    onTestFinished(() => {
      useSurfaceHostSelectionStore.setState(
        useSurfaceHostSelectionStore.getInitialState(),
        true,
      );
    });
    useProjectsStore.setState({
      projects: [{ ...PROJECT_A, folders: [SAME_PATH] }, PROJECT_B],
    });
    const draftId = useLandingDraftStore.getState().createDraft(null);
    renderDraft(draftId);
    render(
      <>
        <ProjectsRow draftId={draftId} />
        <ProjectNewTaskHost />
      </>,
    );
    await waitForEditorReady();
    await userEvent.type(
      screen.getByRole("textbox", {
        name: "Ask Traycer anything. @ mention for context",
      }),
      "ship it",
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Add this task to Project A" }),
    );

    await waitFor(() => {
      expect(attachedFileNames(editorDocument())).toEqual([CONTEXT_FILE]);
    });
    expect(useLandingDraftStore.getState().drafts).toHaveLength(1);
    expect(bindingOf(draftId)?.projectId).toBe("project-a");
    expect(draftRow(draftId).workspace.folders).toEqual(["/work/web"]);
    expect(JSON.stringify(editorDocument())).toContain("ship it");
    expect(useProjectSurfaceStore.getState().newTaskRequest).toBeNull();
  });
});

describe("the project suggestion", () => {
  it.each([
    { match: "the same computer and path", held: SAME_PATH },
    { match: "the same repository", held: SAME_REPO },
  ])(
    "names the one project with $match, and binds on a press",
    async ({ held }) => {
      useProjectsStore.setState({
        projects: [
          { ...PROJECT_A, folders: [held] },
          { ...PROJECT_B, folders: [PATH_ELSEWHERE] },
        ],
      });
      const draftId = draftWithFolder();
      render(<LandingProjectNotice draftId={draftId} />);
      const suggestion = screen.getByRole("button", {
        name: "Add to Project A?",
      });
      expect(bindingOf(draftId)).toBeNull();

      await userEvent.click(suggestion);

      expect(bindingOf(draftId)?.projectId).toBe("project-a");
      expect(screen.queryByRole("button", { name: /Add to/ })).toBeNull();
    },
  );

  it.each([
    {
      case: "two projects match",
      projects: [
        { ...PROJECT_A, folders: [SAME_PATH] },
        { ...PROJECT_B, folders: [SAME_REPO] },
      ],
    },
    {
      case: "the only path match is on another computer",
      projects: [{ ...PROJECT_A, folders: [PATH_ELSEWHERE] }],
    },
    {
      case: "the only match is archived",
      projects: [{ ...PROJECT_A, folders: [SAME_PATH], archived: true }],
    },
  ])("is not shown when $case", ({ projects }) => {
    useProjectsStore.setState({ projects });
    render(<LandingProjectNotice draftId={draftWithFolder()} />);

    expect(screen.queryByRole("button", { name: /Add to/ })).toBeNull();
  });
});
