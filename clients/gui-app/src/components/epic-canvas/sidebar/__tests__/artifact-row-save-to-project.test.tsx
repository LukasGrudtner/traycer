/**
 * "Save to project" in an artifact row's menu: the real menu, mutation,
 * projects store and toasts over a real task session. The task's lanes are the
 * host boundary: they serve the row, and the body once the save asks for it.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast, Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { ArtifactStreamClientFactory } from "@traycer-clients/shared/epic-lanes";
import type { ArtifactStreamCallbacks } from "@traycer-clients/shared/host-transport/artifact-stream-client";
import { artifactSubscribeServerFrameSchemaV10 } from "@traycer/protocol/host/epic/artifact-subscribe";
import { artifactBodyFragmentName } from "@traycer/protocol/persistence/epic/artifacts";
import {
  ArtifactRowMenuItems,
  type ArtifactRowMenuInput,
} from "@/components/epic-canvas/sidebar/artifact-row-menu-items";
import { SidebarRowMoreMenuFrame } from "@/components/epic-canvas/sidebar/sidebar-row-more-menu";
import { serializeArtifactMarkdown } from "@/lib/artifacts/artifact-export";
import {
  noteFixtures,
  projectFixture,
} from "@/lib/projects/__tests__/project-fixtures";
import { projectsKey } from "@/lib/persist";
import {
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  type Project,
} from "@/lib/projects/project-model";
import { EpicSessionContext } from "@/lib/registries/epic-session-registry";
import { encodeDocStateVectorBase64 } from "@/stores/epics/open-epic/runtime/dirty-watermark";
import { absentLaneUnaries } from "@/stores/epics/open-epic/test-support/absent-lane-unaries";
import {
  createLaneSessionDriver,
  laneArtifactRecord,
  laneTask,
} from "@/stores/epics/open-epic/test-support/lane-session-fixture";
import {
  openStoreForTest,
  type OpenedStoreForTest,
} from "@/stores/epics/open-epic/test-support/open-store-for-test";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { SAVE_ARTIFACT_BODY_WAIT_LIMIT_MS } from "@/hooks/projects/use-project-save-artifact-mutation";

const EPIC_ID = "epic-save-to-project";
const ARTIFACT_ID = "artifact-save";
const AUTHORITY_EPOCH = "epoch-1";
const SAVE = "Save to project";
/** How long sonner keeps a dismissed toast, for its exit animation. */
const TOAST_EXIT_MS = 200;
const FILED = [
  { taskId: EPIC_ID, title: "Task", addedAt: 1, startedByMainChat: false },
];

let handle: OpenedStoreForTest | null = null;
let bodyCallbacks: ArtifactStreamCallbacks | null = null;

function openTask(): OpenedStoreForTest {
  const lanes = createLaneSessionDriver({
    unaries: absentLaneUnaries(),
    onLanesOpened: null,
  });
  const artifactFactory: ArtifactStreamClientFactory = ({ callbacks }) => {
    bodyCallbacks = callbacks;
    return {
      applyUpdate: () => undefined,
      awareness: () => undefined,
      close: () => undefined,
    };
  };
  const opened = openStoreForTest({
    epicId: EPIC_ID,
    userId: null,
    factories: {
      ...lanes.factories,
      laneSelection: {
        ...lanes.factories.laneSelection,
        artifactStreamClientFactory: artifactFactory,
      },
    },
    writeCommand: null,
  });
  lanes.serve(
    laneTask({
      authorityEpoch: AUTHORITY_EPOCH,
      artifactRecords: [
        laneArtifactRecord({
          id: ARTIFACT_ID,
          title: "Design",
          kind: "spec",
          parentId: null,
          revision: 0,
        }),
      ],
    }),
  );
  return opened;
}

function paragraph(text: string): Y.XmlElement {
  const element = new Y.XmlElement("paragraph");
  element.insert(0, [new Y.XmlText(text)]);
  return element;
}

function bulletList(text: string): Y.XmlElement {
  const item = new Y.XmlElement("listItem");
  item.insert(0, [paragraph(text)]);
  const list = new Y.XmlElement("bulletList");
  list.insert(0, [item]);
  return list;
}

function bodyDoc(block: Y.XmlElement): Y.Doc {
  const doc = new Y.Doc();
  doc.getXmlFragment(artifactBodyFragmentName(ARTIFACT_ID)).insert(0, [block]);
  return doc;
}

/** The host serving the body the save is waiting for. */
async function serveBody(donor: Y.Doc): Promise<void> {
  await waitFor(() => expect(bodyCallbacks).not.toBeNull());
  const frame = artifactSubscribeServerFrameSchemaV10.parse({
    kind: "doc",
    hasBinaryPayload: true,
    authorityEpoch: AUTHORITY_EPOCH,
    artifactId: ARTIFACT_ID,
    docGuid: "guid-save",
    stateVectorBase64: encodeDocStateVectorBase64(donor),
  });
  if (frame.kind !== "doc") throw new Error(`expected a doc, ${frame.kind}`);
  await act(async () => {
    bodyCallbacks?.onDoc(frame, Y.encodeStateAsUpdate(donor));
    await handle?.flush();
    await handle?.flush();
  });
}

function openRowMenu(nodeName: string): void {
  if (handle === null) throw new Error("no store");
  const input: ArtifactRowMenuInput = {
    epicId: EPIC_ID,
    nodeId: ARTIFACT_ID,
    nodeName,
    markdown: true,
    artifactType: "spec",
    canMutate: true,
    renameBusy: false,
    exportPending: false,
    deletePending: false,
    onExport: () => undefined,
    onShare: () => undefined,
    onStartRename: () => undefined,
    onPerformDelete: () => undefined,
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EpicSessionContext.Provider value={handle}>
        <SidebarRowMoreMenuFrame
          nodeId={ARTIFACT_ID}
          label="Row actions"
          drawn={{ className: "", size: "icon-xs" }}
        >
          <ArtifactRowMenuItems input={input} surface="dropdown" />
        </SidebarRowMoreMenuFrame>
      </EpicSessionContext.Provider>
      <Toaster />
    </QueryClientProvider>,
  );
  fireEvent.pointerDown(screen.getByRole("button", { name: "Row actions" }), {
    button: 0,
  });
}

async function chooseSave(nodeName: string, donor: Y.Doc): Promise<void> {
  openRowMenu(nodeName);
  fireEvent.click(await screen.findByRole("menuitem", { name: SAVE }));
  await serveBody(donor);
}

function storedProject(): Project {
  const project = selectProject(useProjectsStore.getState(), "project-a");
  if (project === null) throw new Error("project-a is not stored");
  return project;
}

beforeEach(() => {
  bodyCallbacks = null;
  useProjectsStore.setState({
    projects: [projectFixture({ tasks: FILED })],
  });
  useProjectSurfaceStore.setState({ page: null });
  handle = openTask();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  handle?.dispose();
  handle = null;
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ page: null });
});

describe("Save to project on an artifact row", () => {
  it("copies the artifact into a note of the task's project, and Open shows it", async () => {
    const donor = bodyDoc(bulletList("Ship it on Friday."));
    const markdown = serializeArtifactMarkdown(
      donor.getXmlFragment(artifactBodyFragmentName(ARTIFACT_ID)),
    );
    expect(markdown).toContain("- Ship it on Friday.");

    await chooseSave("Release plan", donor);

    await screen.findByText("Saved to Project A");
    expect(storedProject().notes).toEqual([
      expect.objectContaining({
        title: "Release plan",
        body: markdown,
        includeInNewTasks: false,
        source: { taskId: EPIC_ID, artifactTitle: "Release plan" },
      }),
    ]);
    expect(screen.queryByText(/The note was cut/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(useProjectSurfaceStore.getState().page).toEqual({
      projectId: "project-a",
      tab: "knowledge",
      noteId: storedProject().notes[0].id,
    });
  });

  it("cuts a title and body over a note's limits, and says the note was cut", async () => {
    const title = "T".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH + 10);
    const cutTitle = "T".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH);

    await chooseSave(
      title,
      bodyDoc(paragraph("a".repeat(PROJECT_NOTE_BODY_MAX_LENGTH + 50))),
    );

    await screen.findByText(
      `The note was cut to ${PROJECT_NOTE_BODY_MAX_LENGTH.toLocaleString()} characters.`,
    );
    expect(storedProject().notes).toEqual([
      expect.objectContaining({
        title: cutTitle,
        body: "a".repeat(PROJECT_NOTE_BODY_MAX_LENGTH),
        source: { taskId: EPIC_ID, artifactTitle: cutTitle },
      }),
    ]);
  });

  it("says so, and adds nothing, for a project with all the notes it can hold", async () => {
    const notes = noteFixtures(PROJECT_NOTES_MAX_COUNT);
    useProjectsStore.setState({
      projects: [projectFixture({ tasks: FILED, notes })],
    });

    await chooseSave("Release plan", bodyDoc(paragraph("Body")));

    await screen.findByText(
      `“Project A” already has ${PROJECT_NOTES_MAX_COUNT} notes. Delete one first.`,
    );
    expect(storedProject().notes).toEqual(notes);
  });

  it("claims no save when storage refuses the note", async () => {
    const success = vi.spyOn(toast, "success");
    const error = vi.spyOn(toast, "error");
    const writeThrough = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(
      function refuseProjects(key: string, value: string) {
        if (key === projectsKey(null)) {
          throw new DOMException("quota", "QuotaExceededError");
        }
        writeThrough(key, value);
      },
    );

    await chooseSave("Release plan", bodyDoc(paragraph("Body")));

    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        "Couldn't save your project changes.",
        expect.anything(),
      ),
    );
    expect(success).not.toHaveBeenCalled();
    expect(storedProject().notes).toEqual([]);
  });

  it("gives up on a body that never arrives, and saves nothing when it does", async () => {
    vi.useFakeTimers();
    const advance = (milliseconds: number): Promise<void> =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(milliseconds);
      });
    const saving = "Saving “Release plan” to the project";
    openRowMenu("Release plan");
    await advance(0);
    fireEvent.click(screen.getByRole("menuitem", { name: SAVE }));
    await advance(500);
    expect(screen.getByText(saving)).toBeTruthy();

    await advance(SAVE_ARTIFACT_BODY_WAIT_LIMIT_MS);
    // A step of its own: the toast is dismissed during the one above, and the
    // timer that removes it is set when React commits at the end of that step.
    await advance(TOAST_EXIT_MS);

    expect(screen.getByText("“Release plan” is still loading.")).toBeTruthy();
    expect(screen.queryByText(saving)).toBeNull();
    expect(storedProject().notes).toEqual([]);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Row actions" }), {
      button: 0,
    });
    await advance(0);
    expect(
      screen
        .getByRole("menuitem", { name: SAVE })
        .getAttribute("aria-disabled"),
    ).toBeNull();

    // Testing Library's waits hang on Vitest's fake clock.
    vi.useRealTimers();
    await serveBody(bodyDoc(paragraph("Late")));

    expect(storedProject().notes).toEqual([]);
  });

  it.each([
    { where: "a task in no project", projects: [] },
    {
      where: "a task in an archived project",
      projects: [projectFixture({ tasks: FILED, archived: true })],
    },
  ])("is not offered for $where", async ({ projects }) => {
    useProjectsStore.setState({ projects });

    openRowMenu("Release plan");

    await screen.findByRole("menuitem", { name: "Rename" });
    expect(screen.queryByRole("menuitem", { name: SAVE })).toBeNull();
  });
});
