import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { getDefaultBindings } from "@/lib/keybindings/actions";
import type { KeybindingRouter } from "@/lib/keybindings/dispatch";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { CommandPaletteRoot } from "@/providers/command-palette-provider";
import { useCommandPaletteStore } from "@/stores/command-palette/command-palette-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useKeybindingStore } from "@/stores/settings/keybinding-store";

/** The project commands write stores and navigate nowhere. */
const ROUTER: KeybindingRouter = {
  getPathname: () => "/",
  navigateHome: () => undefined,
  navigateSettings: () => undefined,
  navigateToEpic: () => undefined,
  navigateToEpicTab: () => undefined,
  navigateToEpicList: () => undefined,
  navigateSettingsSection: () => undefined,
  navigateToTabIntent: () => undefined,
  goBack: () => undefined,
  goForward: () => undefined,
  isHistoryNavAvailable: () => false,
  canGoBack: () => false,
  canGoForward: () => false,
};

function resetStores(): void {
  useCommandPaletteStore.setState({
    open: false,
    query: "",
    recentIds: [],
    pinnedIds: [],
  });
  useKeybindingStore.setState({ bindings: getDefaultBindings() });
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({
    page: null,
    createDialog: null,
    newTaskRequest: null,
    deleteDialog: null,
  });
  window.localStorage.clear();
}

function openPalette(): void {
  render(
    <CommandPaletteRoot adapter={ROUTER}>
      <div>app</div>
    </CommandPaletteRoot>,
  );
  act(() => {
    useCommandPaletteStore.getState().setOpen(true);
  });
}

async function select(label: string): Promise<void> {
  fireEvent.click(await screen.findByText(label));
}

beforeEach(resetStores);

afterEach(() => {
  cleanup();
  resetStores();
});

describe("CommandPalette project commands", () => {
  beforeEach(() => {
    useProjectsStore.setState({
      projects: [
        projectFixture({ id: "alpha", name: "Alpha" }),
        projectFixture({ id: "shelved", name: "Shelved", archived: true }),
      ],
    });
  });

  it("offers opening every project, and a new task for active ones only", async () => {
    openPalette();

    expect(await screen.findByText("Open project: Alpha")).toBeTruthy();
    expect(screen.getByText("New task in Alpha")).toBeTruthy();
    expect(screen.getByText("New project")).toBeTruthy();
    expect(screen.getByText("Open project: Shelved (archived)")).toBeTruthy();
    expect(screen.queryByText("Open project: Shelved")).toBeNull();
    expect(screen.queryByText("New task in Shelved")).toBeNull();
  });

  it("asks for the create dialog, with no task to file, from New project", async () => {
    openPalette();

    await select("New project");

    await waitFor(() => {
      expect(useProjectSurfaceStore.getState().createDialog).toEqual({
        fileTaskId: null,
        fileTaskTitle: null,
        bindDraftId: null,
      });
    });
  });

  it("opens the project's tasks from Open project", async () => {
    openPalette();

    await select("Open project: Alpha");

    await waitFor(() => {
      expect(useProjectSurfaceStore.getState().page).toEqual({
        projectId: "alpha",
        tab: "tasks",
        noteId: null,
      });
    });
  });

  it("opens an archived project's settings from Open project", async () => {
    openPalette();

    await select("Open project: Shelved (archived)");

    await waitFor(() => {
      expect(useProjectSurfaceStore.getState().page).toEqual({
        projectId: "shelved",
        tab: "settings",
        noteId: null,
      });
    });
  });

  it("requests a task in the project from New task in", async () => {
    openPalette();

    await select("New task in Alpha");

    await waitFor(() => {
      const request = useProjectSurfaceStore.getState().newTaskRequest;
      expect(request?.projectId).toBe("alpha");
      expect(request?.requestId.length).toBeGreaterThan(0);
    });
  });
});
