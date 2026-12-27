/**
 * "Save to project" on an artifact row: the real phone row menu (which shares
 * its entry with the desktop tree's menus), mutation, projects store and toasts
 * over a real task session. The artifact's body is the host boundary.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { SwitcherRowActions } from "@/components/epic-canvas/mobile/switcher-row-actions";
import { SAVE_ARTIFACT_BODY_WAIT_LIMIT_MS } from "@/hooks/projects/use-project-save-artifact-mutation";
import { serializeArtifactMarkdown } from "@/lib/artifacts/artifact-export";
import {
  noteFixtures,
  projectFixture,
} from "@/lib/projects/__tests__/project-fixtures";
import {
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  type Project,
} from "@/lib/projects/project-model";
import { EpicSessionContext } from "@/lib/registries/epic-session-registry";
import {
  openStoreForTest,
  type OpenedStoreForTest,
} from "@/stores/epics/open-epic/test-support/open-store-for-test";
import type { ArtifactProjection } from "@/stores/epics/open-epic/types";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

// The row's other actions call the host; none of them is under test.
vi.mock("@/hooks/epic/use-epic-export-artifacts-mutation", () => ({
  useEpicExportArtifacts: () => ({
    mutate: () => undefined,
    isPending: false,
  }),
}));
vi.mock("@/hooks/epic/use-epic-chat-mutations", () => ({
  useEpicDeleteChat: () => ({ mutate: () => undefined, isPending: false }),
  useEpicRenameChat: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/epic/use-epic-tui-agent-mutations", () => ({
  useEpicDeleteTuiAgent: () => ({ mutate: () => undefined, isPending: false }),
  useEpicRenameTuiAgent: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/epic/use-epic-node-mutations", () => ({
  useEpicDeleteArtifact: () => ({ mutate: () => undefined, isPending: false }),
  useEpicRenameArtifact: () => ({ mutate: () => undefined, isPending: false }),
}));
vi.mock("@/hooks/terminal/use-terminal-kill-for-mutation", () => ({
  useTerminalKillFor: () => ({ mutate: () => undefined, isPending: false }),
}));
vi.mock("@/hooks/terminal/use-terminal-rename-for-mutation", () => ({
  useTerminalRenameFor: () => ({ mutate: () => undefined, isPending: false }),
}));
vi.mock("@/hooks/epic/use-epic-record-mutation-client", () => ({
  useEpicRecordMutationClient: () => () => null,
}));
vi.mock("@/hooks/epic/use-deleted-artifacts-available", () => ({
  useDeletedArtifactsAvailable: () => false,
}));

const EPIC_ID = "epic-save-to-project";
const ARTIFACT_ID = "artifact-save";
const NAME = "Release plan";
const SAVE = "Save to project";
const SAVING = `Saving “${NAME}” to the project`;
const FILED = [
  { taskId: EPIC_ID, title: "Task", addedAt: 1, startedByMainChat: false },
];

let handle: OpenedStoreForTest;
let serveBody: (text: string) => Promise<void>;
let bodyReleased: number;
let body: Y.XmlFragment;

function openTask(kind: ArtifactProjection["kind"]): void {
  handle = openStoreForTest({
    epicId: EPIC_ID,
    userId: null,
    factories: {
      streamClientFactory: () => ({
        applyUpdate: () => undefined,
        awareness: () => undefined,
        applyArtifactRoomUpdate: () => undefined,
        artifactRoomAwareness: () => undefined,
        retryMigration: () => undefined,
        closeAsync: () => Promise.resolve(),
        close: () => undefined,
      }),
      laneSelection: null,
    },
    writeCommand: null,
  });
  body = new Y.Doc().getXmlFragment("body");
  const resident = Promise.withResolvers<void>();
  serveBody = async (text) => {
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(text)]);
    body.insert(0, [paragraph]);
    await act(async () => {
      resident.resolve();
      await resident.promise;
    });
  };
  handle.store.setState({
    permissionRole: "editor",
    artifacts: {
      byId: {
        [ARTIFACT_ID]: {
          id: ARTIFACT_ID,
          kind,
          title: NAME,
          folderName: "release-plan",
          parentId: null,
          artifactRoomId: null,
          createdAt: 1,
          updatedAt: 1,
          status: null,
          createdManually: true,
        },
      },
      allIds: [ARTIFACT_ID],
    },
    acquireResidentArtifactBodyLease: () => ({
      resident: resident.promise,
      release: () => {
        bodyReleased += 1;
      },
    }),
    getArtifactFragment: () => body,
  });
}

function renderRow(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EpicSessionContext.Provider value={handle}>
        <SwitcherRowActions
          epicId={EPIC_ID}
          tabId="tab-1"
          kind="artifact"
          nodeId={ARTIFACT_ID}
          name={NAME}
        />
      </EpicSessionContext.Provider>
      <Toaster />
    </QueryClientProvider>,
  );
}

function openMenu(): void {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: `Actions for ${NAME}` }),
    { button: 0 },
  );
}

async function chooseSave(): Promise<void> {
  renderRow();
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: SAVE }));
}

function stored(): Project {
  const project = selectProject(useProjectsStore.getState(), "project-a");
  if (project === null) throw new Error("project-a is not stored");
  return project;
}

beforeEach(() => {
  bodyReleased = 0;
  useProjectsStore.setState({ projects: [projectFixture({ tasks: FILED })] });
  openTask("spec");
});

afterEach(() => {
  // First: the reset below writes to storage.
  vi.restoreAllMocks();
  vi.useRealTimers();
  cleanup();
  toast.dismiss();
  handle.dispose();
  useProjectsStore.setState({ projects: [] });
});

describe("Save to project on an artifact row", () => {
  it("copies the title and body into a note that new tasks do not get, disabled meanwhile", async () => {
    await chooseSave();
    openMenu();
    expect(
      screen
        .getByRole("menuitem", { name: SAVE })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await serveBody("Ship it on Friday.");

    await screen.findByText("Saved to Project A");
    expect(stored().notes).toEqual([
      expect.objectContaining({
        title: NAME,
        body: serializeArtifactMarkdown(body),
        includeInNewTasks: false,
        source: { taskId: EPIC_ID, artifactTitle: NAME },
      }),
    ]);
    expect(stored().notes[0].body).toContain("Ship it on Friday.");
    expect(screen.queryByText(/The note was cut/)).toBeNull();
    expect(bodyReleased).toBe(1);
  });

  it("cuts a body over a note's limit, and says so", async () => {
    await chooseSave();

    await serveBody("a".repeat(PROJECT_NOTE_BODY_MAX_LENGTH + 50));

    await screen.findByText(
      `The note was cut to ${PROJECT_NOTE_BODY_MAX_LENGTH.toLocaleString()} characters.`,
    );
    expect(stored().notes[0].body).toBe(
      "a".repeat(PROJECT_NOTE_BODY_MAX_LENGTH),
    );
  });

  it("refuses for a project with all the notes it can hold", async () => {
    const notes = noteFixtures(PROJECT_NOTES_MAX_COUNT);
    useProjectsStore.setState({
      projects: [projectFixture({ tasks: FILED, notes })],
    });
    await chooseSave();

    await serveBody("Body");

    await screen.findByText(
      `“Project A” already has ${PROJECT_NOTES_MAX_COUNT} notes. Delete one first.`,
    );
    expect(stored().notes).toEqual(notes);
  });

  it("refuses when the task left the project while the body loaded", async () => {
    await chooseSave();
    act(() => {
      useProjectsStore.setState({
        projects: [projectFixture({ tasks: FILED, archived: true })],
      });
    });

    await serveBody("Body");

    await screen.findByText("This task is no longer in an active project.");
    expect(stored().notes).toEqual([]);
  });

  it("claims no save when storage refuses the note", async () => {
    await chooseSave();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    await serveBody("Body");

    await screen.findByText("Couldn't save your project changes.");
    expect(screen.queryByText("Saved to Project A")).toBeNull();
    expect(stored().notes).toEqual([]);
  });

  it("gives up on a body after the wait limit, and releases one that arrives late", async () => {
    vi.useFakeTimers();
    const advance = (milliseconds: number): Promise<void> =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(milliseconds);
      });
    renderRow();
    openMenu();
    await advance(0);
    fireEvent.click(screen.getByRole("menuitem", { name: SAVE }));
    await advance(500);
    expect(screen.getByText(SAVING)).toBeTruthy();

    await advance(SAVE_ARTIFACT_BODY_WAIT_LIMIT_MS);
    // Sonner removes a dismissed toast after its exit animation.
    await advance(500);

    expect(screen.getByText(`“${NAME}” is still loading.`)).toBeTruthy();
    expect(screen.queryByText(SAVING)).toBeNull();

    await serveBody("Late");
    await advance(0);

    expect(bodyReleased).toBe(1);
    expect(stored().notes).toEqual([]);
  });

  it.each([
    { where: "a task in no project", projects: [], kind: "spec" },
    {
      where: "a task in an archived project",
      projects: [projectFixture({ tasks: FILED, archived: true })],
      kind: "spec",
    },
    {
      where: "an artifact that is not Markdown",
      projects: [projectFixture({ tasks: FILED })],
      kind: "html",
    },
  ] as const)("is not offered for $where", async ({ projects, kind }) => {
    handle.dispose();
    openTask(kind);
    useProjectsStore.setState({ projects });
    renderRow();

    openMenu();

    await screen.findByRole("menuitem", { name: "Rename" });
    expect(screen.queryByRole("menuitem", { name: SAVE })).toBeNull();
  });
});
