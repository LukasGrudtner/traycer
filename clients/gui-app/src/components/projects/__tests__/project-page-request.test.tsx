/**
 * Which note the project page opens on, as `useProjectSurfaceStore` asks for
 * it, through the real dialog host.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskContextResult } from "@traycer/protocol/host/epic/unary-schemas";
import { ProjectDialogHost } from "@/components/projects/project-dialog-host";
import type { HistoryListedTask } from "@/lib/history-composition/history-row-peer";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

// The Settings tab's task defaults read the hosts, and are not under test.
vi.mock("@/components/projects/project-task-defaults-group", () => ({
  ProjectTaskDefaultsGroup: () => null,
}));
// The main chat card reads the host runtime, and is not under test.
vi.mock("@/components/projects/project-main-chat-card", () => ({
  ProjectMainChatCard: () => null,
  ProjectMainChatStartControls: () => null,
}));
// The Tasks tab's reads of the host and the router.
vi.mock(
  "@/hooks/epic/use-epic-get-task-contexts-query",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/hooks/epic/use-epic-get-task-contexts-query")
    >()),
    useEpicGetTaskContexts: () => ({
      tasksById: new Map<string, HistoryListedTask>(),
      resolutionsById: new Map<string, TaskContextResult>(),
      localHomedTaskIds: new Set<string>(),
    }),
  }),
);
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => Promise.resolve(),
  useRouterState: (options: {
    readonly select: (state: {
      readonly location: { readonly pathname: string };
    }) => string;
  }) => options.select({ location: { pathname: "/" } }),
}));

const PROJECT = projectFixture({
  notes: [
    {
      id: "note-a",
      title: "Release checklist",
      body: "Body",
      includeInNewTasks: false,
      updatedAt: 1,
      source: null,
    },
    {
      id: "note-b",
      title: "Style guide",
      body: "Other body",
      includeInNewTasks: false,
      updatedAt: 1,
      source: null,
    },
  ],
});

function renderHost(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectDialogHost />
    </QueryClientProvider>,
  );
}

function openNote(noteId: string): void {
  act(() => {
    useProjectSurfaceStore.getState().openProjectNote(PROJECT.id, noteId);
  });
}

function expectNoteShown(): void {
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveProperty(
    "value",
    "Release checklist",
  );
}

function expectInstructionsShown(): void {
  expect(screen.getByRole("textbox", { name: "Instructions" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
}

beforeEach(() => {
  useProjectsStore.setState({ projects: [PROJECT] });
  useProjectSurfaceStore.setState({ page: null });
});

afterEach(() => {
  cleanup();
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ page: null });
});

describe("the project page asked to open a note", () => {
  it("opens on that note", () => {
    renderHost();

    openNote("note-a");

    expectNoteShown();
  });

  it("selects the note on a page already open", () => {
    useProjectSurfaceStore.getState().openProjectPage(PROJECT.id, "knowledge");
    renderHost();
    expectInstructionsShown();

    openNote("note-a");

    expectNoteShown();
  });

  it("keeps a later pick across a change of tab", async () => {
    const user = userEvent.setup();
    renderHost();
    openNote("note-a");

    await user.click(screen.getByRole("button", { name: "Instructions" }));
    await user.click(screen.getByRole("tab", { name: /^Tasks/ }));
    await user.click(screen.getByRole("tab", { name: "Knowledge" }));

    expectInstructionsShown();
  });

  it("is dropped over an unsaved edit of another note, and not replayed", async () => {
    const user = userEvent.setup();
    renderHost();
    openNote("note-a");
    await user.type(screen.getByRole("textbox", { name: "Note" }), " unsaved");

    openNote("note-b");

    expectNoteShown();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Body unsaved",
    );

    await user.click(screen.getByRole("button", { name: "Discard" }));

    expectNoteShown();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveProperty(
      "value",
      "Body",
    );
  });

  it("leaves the Settings tab up over an unsaved edit there", async () => {
    const user = userEvent.setup();
    useProjectSurfaceStore.getState().openProjectPage(PROJECT.id, "settings");
    renderHost();
    await user.type(screen.getByRole("textbox", { name: "Name" }), " renamed");

    openNote("note-b");

    expect(
      screen
        .getByRole("tab", { name: "Settings" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty(
      "value",
      "Project A renamed",
    );
  });

  it("shows the instructions for a note the project does not have", () => {
    renderHost();

    openNote("note-gone");

    expectInstructionsShown();
  });
});
