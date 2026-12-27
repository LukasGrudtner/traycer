/**
 * The real side-strip DOM under the real `RootDndProvider`: the row list's
 * scroller, its m.div frames and the rows' drag handles are what the drag
 * model reads, so this pins the attributes and refs where they actually live.
 * A row reorders along y, the drag overlay is the side row, and a sideways
 * pull into the content tears the tab off (S-11). Rects are stubbed: jsdom
 * measures zeros.
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import { useDraggable } from "@dnd-kit/core";
import {
  ARTIFACT_TAB_DND_TYPE,
  getArtifactTabDragId,
  type EpicCanvasArtifactTabDragData,
} from "@/components/epic-canvas/dnd/dnd";
import { useEpicDndStore } from "@/components/epic-canvas/dnd/dnd-store";
import { collectPanes } from "@/stores/epics/canvas/tile-tree";
import type { EpicNodeRef } from "@/stores/epics/canvas/types";
import { RootDndProvider } from "@/components/epic-canvas/dnd/root-dnd-provider";
import {
  OrganizationContext,
  type OrganizationContextValue,
} from "@/hooks/organization/organization-context";
import { EPIC_CANVAS_DRAG_ACTIVATION_DISTANCE } from "@/components/epic-canvas/dnd/epic-canvas-pointer-sensor";
import { HEADER_STRIP_SCROLL_TEST_ID } from "@/components/layout/tabs/header-strip-geometry";
import { SideStripRowList } from "@/components/layout/tabs/side-strip/side-strip-row-list";
import { StripNeedsYouScope } from "@/components/layout/tabs/side-strip/strip-needs-you-scope";
import { StripSectionsScope } from "@/components/layout/tabs/side-strip/strip-sections-scope";
import {
  publishTabDetachHandler,
  resetTabDetachHandler,
} from "@/components/layout/tabs/tab-detach-channel";
import { useTabStripController } from "@/components/layout/tabs/tab-strip-controller";
import { TabStripIndicatorScope } from "@/components/layout/tabs/tab-strip-indicator-scope";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { TaskPinnedState } from "@/hooks/epic/use-epic-task-pinned-states-query";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";
import { installTabSyncCoordinator } from "@/lib/tab-sync/tab-sync-coordinator";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { tabItemId, tabRefKey } from "@/stores/tabs/layout";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useTabsStore } from "@/stores/tabs/store";
import type { TabRef } from "@/stores/tabs/types";
import {
  __resetAgentActivityStoreForTests,
  __setAgentActivityStateForTests,
} from "@/stores/agent-activity-store";
import { DEFAULT_ARRANGEMENT } from "@/lib/layout/layout-arrangement";
import {
  DEFAULT_LAYOUT_SNAPSHOT,
  useLayoutStore,
} from "@/stores/layout/layout-store";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";

vi.mock("@/hooks/notifications/use-host-notification-indicators-query", () => ({
  useHostNotificationIndicators: () => ({
    data: { epics: {}, chats: {} },
    isPending: false,
    isFetching: false,
    error: null,
    refetch: () => Promise.resolve(),
  }),
}));
vi.mock(
  "@/hooks/epic/use-epic-task-pinned-states-query",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/hooks/epic/use-epic-task-pinned-states-query")
      >();
    return {
      ...actual,
      useEpicTaskPinnedStates: () => new Map<string, TaskPinnedState>(),
    };
  },
);
vi.mock("@/hooks/epic/use-epic-set-pinned-mutation", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/hooks/epic/use-epic-set-pinned-mutation")
    >();
  return {
    ...actual,
    useEpicSetPinned: () => ({ mutate: vi.fn() }),
    usePendingSetPinnedEpicIds: () => new Set<string>(),
  };
});
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => null,
}));
vi.mock("@/hooks/epic/use-epic-pin-local-home-support", () => ({
  useEpicPinLocalHomeSupported: () => false,
}));
vi.mock("@/lib/host", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/host")>();
  return {
    ...actual,
    useHostClient: () => ({ getActiveHostId: () => "host-a" }),
  };
});

installTabSyncCoordinator({ readyPromise: Promise.resolve() });

const STRIP_WIDTH = 240;
const STRIP_HEIGHT = 600;
const ROW_HEIGHT = 32;
/** A row and the 2px gap under it. */
const ROW_PITCH = 34;
const IN_BAND = STRIP_WIDTH / 2;
/** More than 24px past a left strip's band, into the content. */
const INTO_CONTENT = STRIP_WIDTH + 30;

const ALPHA: TabRef = { kind: "epic", id: "e-alpha" };
const REFS: ReadonlyArray<TabRef> = [
  ALPHA,
  { kind: "epic", id: "e-beta" },
  { kind: "epic", id: "e-gamma" },
];

function seedTabs(): void {
  for (const ref of REFS) {
    const name = ref.id.slice(2);
    useEpicCanvasStore.getState().seedEpic(ref.id, { tabId: ref.id, name }, []);
  }
  useTabsStore.setState({
    version: 2,
    items: REFS.map((ref) => ({ kind: "tab", id: tabItemId(ref), ref })),
    activeItemId: tabItemId(ALPHA),
    stripOrder: REFS,
    systemTabs: { history: null, settings: null },
  });
}

/**
 * The scroller at (0, 0, 240, 600); the n-th strip frame at (0, 34n, 240, 32),
 * and every element inside a frame at its frame's box.
 */
function installStripGeometry(): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement): DOMRect {
      if (this.getAttribute("data-testid") === HEADER_STRIP_SCROLL_TEST_ID) {
        return new DOMRect(0, 0, STRIP_WIDTH, STRIP_HEIGHT);
      }
      // jsdom lays nothing out: every element outside a frame is a zero box.
      const frame = this.closest("[data-strip-item-id]");
      const scroller =
        frame === null
          ? null
          : frame.closest(`[data-testid="${HEADER_STRIP_SCROLL_TEST_ID}"]`);
      if (frame === null || scroller === null) {
        return new DOMRect(0, 0, 0, 0);
      }
      const index = [
        ...scroller.querySelectorAll("[data-strip-item-id]"),
      ].indexOf(frame);
      return new DOMRect(0, ROW_PITCH * index, STRIP_WIDTH, ROW_HEIGHT);
    },
  );
}

/** The row list under the scopes `SideTabStrip` mounts it in. */
function SideStripHost(): ReactNode {
  const controller = useTabStripController();
  return (
    <>
      <StripNeedsYouScope controller={controller}>
        <TabStripIndicatorScope indicators={controller.indicators}>
          <StripSectionsScope controller={controller}>
            <SideStripRowList
              controller={controller}
              edge="left"
              variant="expanded"
            />
          </StripSectionsScope>
        </TabStripIndicatorScope>
      </StripNeedsYouScope>
      {controller.dialogs}
    </>
  );
}

async function mountSideStrip(): Promise<void> {
  await mountSideStripWithin(null);
}

async function mountSideStripWithin(
  organization: OrganizationContextValue | null,
): Promise<void> {
  await mountSideStripBeside(organization, null);
}

/** `beside` shares the strip's drag context, as the canvas does. */
async function mountSideStripBeside(
  organization: OrganizationContextValue | null,
  beside: ReactNode,
): Promise<void> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <OrganizationContext value={organization}>
          <TooltipProvider>
            <RootDndProvider>
              <SideStripHost />
              {beside}
            </RootDndProvider>
          </TooltipProvider>
        </OrganizationContext>
      </QueryClientProvider>
    ),
  });
  const elsewhere = createRoute({
    getParentRoute: () => rootRoute,
    path: "/elsewhere",
    component: () => null,
  });
  const epicTabRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/epics/$epicId/$tabId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([elsewhere, epicTabRoute]),
    history: createMemoryHistory({ initialEntries: ["/elsewhere"] }),
  });
  await act(async () => {
    render(<RouterProvider router={router} />);
    await router.load();
  });
  await screen.findByTestId("tab-epic-e-alpha");
}

interface RowDrag {
  readonly source: HTMLElement;
  readonly pointerId: number;
}

/**
 * Presses the row drawn `index`th from the top at its centre and crosses the
 * activation distance on y.
 */
function pressRow(testId: string, index: number, pointerId: number): RowDrag {
  const source = screen.getByTestId(testId);
  const centre = ROW_PITCH * index + ROW_HEIGHT / 2;
  act(() => {
    fireEvent.pointerDown(source, {
      pointerId,
      isPrimary: true,
      button: 0,
      clientX: IN_BAND,
      clientY: centre,
    });
  });
  act(() => {
    fireEvent.pointerMove(source, {
      pointerId,
      clientX: IN_BAND,
      clientY: centre + EPIC_CANVAS_DRAG_ACTIVATION_DISTANCE + 1,
    });
  });
  return { source, pointerId };
}

function moveTo(drag: RowDrag, x: number, y: number): void {
  act(() => {
    fireEvent.pointerMove(drag.source, {
      pointerId: drag.pointerId,
      clientX: x,
      clientY: y,
    });
  });
}

function releaseAt(drag: RowDrag, x: number, y: number): void {
  act(() => {
    fireEvent.pointerUp(drag.source, {
      pointerId: drag.pointerId,
      clientX: x,
      clientY: y,
    });
  });
}

describe("SideStripRowList under RootDndProvider", () => {
  beforeEach(() => {
    __resetTabNavigationControllerForTesting();
    resetTabDetachHandler();
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    seedTabs();
    installStripGeometry();
  });

  afterEach(() => {
    cleanup();
    resetTabDetachHandler();
    vi.restoreAllMocks();
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  });

  it("reorders a row along y with the side row as the drag overlay", async () => {
    await mountSideStrip();

    const drag = pressRow("tab-epic-e-alpha", 0, 1);
    // The dragged centre (grab offset 16) passes Gamma's centre at 84.
    moveTo(drag, IN_BAND, 120);

    const overlay = screen.getByTestId("header-tab-drag-overlay");
    expect(overlay.querySelector("[data-side-tab]")).not.toBeNull();

    releaseAt(drag, IN_BAND, 120);
    expect(useTabsStore.getState().stripOrder.map((ref) => ref.id)).toEqual([
      "e-beta",
      "e-gamma",
      "e-alpha",
    ]);
  });

  it("tears a row off when it is pulled sideways into the content", async () => {
    const requestOpen = vi.fn();
    publishTabDetachHandler({ isAvailable: true, requestOpen });
    await mountSideStrip();

    const drag = pressRow("tab-epic-e-alpha", 0, 2);
    moveTo(drag, INTO_CONTENT, ROW_HEIGHT / 2);
    releaseAt(drag, INTO_CONTENT, ROW_HEIGHT / 2);

    expect(requestOpen).toHaveBeenCalledTimes(1);
    expect(requestOpen.mock.calls[0]?.[0]).toMatchObject({ id: "e-alpha" });
  });
});

/**
 * The Activity view lists Alpha (running) under Working and Beta and Gamma
 * under Idle, so a drag moves a row among its own section's rows and the order
 * it writes is the strip's own.
 */
describe("SideStripRowList sections under RootDndProvider", () => {
  beforeEach(() => {
    __resetTabNavigationControllerForTesting();
    resetTabDetachHandler();
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    seedTabs();
    installStripGeometry();
    useLayoutStore.setState({
      ...DEFAULT_LAYOUT_SNAPSHOT,
      arrangement: {
        ...DEFAULT_ARRANGEMENT,
        tabStripPlacement: "left",
        sideStripView: "activity",
      },
    });
    __setAgentActivityStateForTests(
      { "e-alpha": { working: ["chat-1"], turn: ["chat-1"] } },
      "local",
      "connected",
    );
  });

  afterEach(() => {
    cleanup();
    resetTabDetachHandler();
    vi.restoreAllMocks();
    __resetAgentActivityStoreForTests();
    useLayoutStore.setState({ ...DEFAULT_LAYOUT_SNAPSHOT });
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  });

  const stripOrder = (): ReadonlyArray<string> =>
    useTabsStore.getState().stripOrder.map((ref) => ref.id);

  it("reorders a row among its own section's rows, writing the strip's order", async () => {
    await mountSideStrip();

    // Gamma is drawn third, under Idle; its centre passes Beta's going up.
    const drag = pressRow("tab-epic-e-gamma", 2, 1);
    moveTo(drag, IN_BAND, 40);

    const beta = screen
      .getByTestId("tab-epic-e-beta")
      .closest("[data-strip-item-id]");
    expect(
      beta?.querySelector('[data-testid="tab-drop-indicator"]'),
    ).not.toBeNull();
    const alpha = screen
      .getByTestId("tab-epic-e-alpha")
      .closest("[data-strip-item-id]");
    expect(
      alpha?.querySelector('[data-testid="tab-drop-indicator"]'),
    ).toBeNull();

    releaseAt(drag, IN_BAND, 40);
    expect(stripOrder()).toEqual(["e-alpha", "e-gamma", "e-beta"]);
  });

  it("offers no drop outside the dragged row's section, however far it is pulled", async () => {
    await mountSideStrip();

    // Beta pulled up over Alpha, which is in Working: Beta stays in Idle.
    const drag = pressRow("tab-epic-e-beta", 1, 1);
    moveTo(drag, IN_BAND, 5);

    expect(screen.queryByTestId("tab-drop-indicator")).toBeNull();

    releaseAt(drag, IN_BAND, 5);
    expect(stripOrder()).toEqual(["e-alpha", "e-beta", "e-gamma"]);
  });
});

/**
 * Web holds Alpha and Beta and Api holds Gamma. A row dragged in this view is
 * never dropped back into the strip, and still tears off. The keyboard drag and
 * the canvas's split slot are `root-dnd-provider-vertical.test.tsx`'s.
 */
describe("SideStripRowList projects under RootDndProvider", () => {
  /** An account that holds the label, without which its changes are refused. */
  function organizationWithLabel(
    command: OrganizationContextValue["command"],
  ): OrganizationContextValue {
    return {
      client: new HostClient<HostRpcRegistry>({
        registry: hostRpcRegistry,
        invalidator: { invalidateHostScope: () => undefined },
        messenger: new MockHostMessenger<HostRpcRegistry>({
          registry: hostRpcRegistry,
          requestId: () => "request-1",
          handlers: {},
        }),
      }),
      supported: true,
      hostSupport: true,
      userId: "user-1",
      view: {
        catalog: [],
        groups: {
          version: "1",
          groups: [
            { groupId: "g", name: "Work", color: "#8ab4f8", position: 0 },
          ],
          memberships: ["e-alpha", "e-beta"].map((taskId, position) => ({
            taskId,
            groupId: "g",
            position,
          })),
        },
        appearances: [],
        taskLabels: {},
        ready: true,
        authenticationRequired: false,
        pending: [],
        failures: [],
      },
      register: () => () => undefined,
      command,
      refresh: () => Promise.resolve(),
      openDialog: () => undefined,
    };
  }

  const labelled = (): void => {
    const member = { color: null, icon: null, groupId: "g" };
    useTabsStore.setState({
      groups: {
        g: {
          name: "Work",
          color: "#8ab4f8",
          collapsed: false,
          organizationOwnerId: "user-1",
        },
      },
      customizations: {
        [tabRefKey(REFS[0])]: member,
        [tabRefKey(REFS[1])]: member,
      },
    });
  };

  /** What a drop in the strip could write: order, splits and labels. */
  function layoutNow() {
    const { items, stripOrder, groups, customizations } =
      useTabsStore.getState();
    return { items, stripOrder, groups, customizations };
  }

  /** Nothing the drag could draw or a release could write is published. */
  function expectNoDropTarget(): void {
    const drag = useEpicDndStore.getState();
    expect(drag.headerStripDragState).toBeNull();
    expect(drag.topLevelStripPairPreview).toBeNull();
    expect([...drag.headerStripOffsets]).toEqual([]);
    expect(screen.queryByTestId("tab-drop-indicator")).toBeNull();
  }

  beforeEach(() => {
    __resetTabNavigationControllerForTesting();
    resetTabDetachHandler();
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    seedTabs();
    useProjectsStore.setState({
      projects: [
        projectFixture({
          id: "web",
          tasks: [
            {
              taskId: "e-alpha",
              title: "alpha",
              addedAt: 1,
              startedByMainChat: false,
            },
            {
              taskId: "e-beta",
              title: "beta",
              addedAt: 1,
              startedByMainChat: false,
            },
          ],
        }),
        projectFixture({
          id: "api",
          tasks: [
            {
              taskId: "e-gamma",
              title: "gamma",
              addedAt: 1,
              startedByMainChat: false,
            },
          ],
        }),
      ],
    });
    // The tasks are idle, and drawn while their "N idle" lines are open.
    useSideTabStripStore.setState({
      openIdleGroupKeys: ["project:web", "project:api"],
    });
    installStripGeometry();
    useLayoutStore.setState({
      ...DEFAULT_LAYOUT_SNAPSHOT,
      arrangement: {
        ...DEFAULT_ARRANGEMENT,
        tabStripPlacement: "left",
        sideStripView: "project",
      },
    });
  });

  afterEach(() => {
    cleanup();
    resetTabDetachHandler();
    vi.restoreAllMocks();
    useProjectsStore.setState({ projects: [] });
    useSideTabStripStore.setState({ openIdleGroupKeys: [] });
    useLayoutStore.setState({ ...DEFAULT_LAYOUT_SNAPSHOT });
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  });

  it.each([
    {
      where: "above its neighbour in the project",
      row: "beta",
      index: 1,
      y: 5,
    },
    { where: "into another project", row: "gamma", index: 2, y: 5 },
    {
      where: "onto the middle of another row",
      row: "gamma",
      index: 2,
      y: ROW_PITCH + ROW_HEIGHT / 2,
    },
  ])(
    "offers and writes nothing for a row dragged $where",
    async ({ row, index, y }) => {
      await mountSideStrip();
      const before = layoutNow();

      const drag = pressRow(`tab-epic-e-${row}`, index, 1);
      moveTo(drag, IN_BAND, y);

      expect(screen.getByTestId("header-tab-drag-overlay")).toBeDefined();
      expectNoDropTarget();

      releaseAt(drag, IN_BAND, y);
      expect(layoutNow()).toEqual(before);
    },
  );

  it("keeps a labelled row's label after a drop in the strip, telling the account nothing", async () => {
    labelled();
    const command = vi.fn(() => Promise.resolve("command-1"));
    await mountSideStripWithin(organizationWithLabel(command));
    const before = layoutNow();

    // Past Gamma, the far side of the label's rows.
    const drag = pressRow("tab-epic-e-beta", 1, 1);
    moveTo(drag, IN_BAND, 3 * ROW_PITCH);
    expect(screen.getByTestId("header-tab-drag-overlay")).toBeDefined();
    releaseAt(drag, IN_BAND, 3 * ROW_PITCH);

    expect(layoutNow()).toEqual(before);
    expect(command).not.toHaveBeenCalled();
  });

  it("tears a row off into a new window", async () => {
    const requestOpen = vi.fn();
    publishTabDetachHandler({ isAvailable: true, requestOpen });
    await mountSideStrip();

    const drag = pressRow("tab-epic-e-alpha", 0, 1);
    moveTo(drag, INTO_CONTENT, ROW_HEIGHT / 2);
    releaseAt(drag, INTO_CONTENT, ROW_HEIGHT / 2);

    expect(requestOpen).toHaveBeenCalledTimes(1);
    expect(requestOpen.mock.calls[0]?.[0]).toMatchObject({ id: "e-alpha" });
  });
});

/** A tile of Alpha's canvas, dragged onto the strip's second row. */
describe("SideStripRowList canvas tile drops under RootDndProvider", () => {
  const TILE: EpicNodeRef = {
    id: "spec-in-task",
    instanceId: "spec-in-task-instance",
    type: "spec",
    name: "Spec in task",
    hostId: "host-a",
  };
  /** Within a few px of the window's left edge, and in the row's middle. */
  const AT_EDGE_X = 2;
  /** The second row's lower half, so the line falls after it. */
  const LOWER_HALF_Y = ROW_PITCH + ROW_HEIGHT - 4;

  function CanvasTileSource(props: {
    readonly data: EpicCanvasArtifactTabDragData;
  }): ReactNode {
    const { listeners, setNodeRef } = useDraggable({
      id: getArtifactTabDragId(props.data.sourceGroupId, props.data.tabId),
      data: props.data,
    });
    return (
      <button ref={setNodeRef} data-testid="canvas-tile-source" {...listeners}>
        canvas tile
      </button>
    );
  }

  /** Mounts the strip in `view` and drags the tile to (`x`, the second row). */
  async function dragTileOntoRow(
    view: "layered" | "project",
    x: number,
  ): Promise<{ readonly release: () => void }> {
    useLayoutStore.setState({
      ...DEFAULT_LAYOUT_SNAPSHOT,
      arrangement: {
        ...DEFAULT_ARRANGEMENT,
        tabStripPlacement: "left",
        sideStripView: view,
      },
    });
    useEpicCanvasStore.getState().openTileInTab(ALPHA.id, TILE);
    const canvas = useEpicCanvasStore.getState().canvasByTabId[ALPHA.id];
    const sourceGroupId = collectPanes(canvas?.root ?? null).at(0)?.id;
    if (sourceGroupId === undefined) throw new Error("Expected source pane");
    await mountSideStripBeside(
      null,
      <CanvasTileSource
        data={{
          kind: ARTIFACT_TAB_DND_TYPE,
          epicId: ALPHA.id,
          viewTabId: ALPHA.id,
          sourceGroupId,
          tabId: TILE.instanceId,
          isPreview: false,
        }}
      />,
    );
    const source = screen.getByTestId("canvas-tile-source");
    const pointer = { pointerId: 1, clientX: x, clientY: LOWER_HALF_Y };
    act(() => {
      fireEvent.pointerDown(source, {
        pointerId: 1,
        isPrimary: true,
        button: 0,
        clientX: 600,
        clientY: 600,
      });
    });
    act(() => {
      fireEvent.pointerMove(source, {
        pointerId: 1,
        clientX: 620,
        clientY: 600,
      });
    });
    act(() => {
      fireEvent.pointerMove(source, pointer);
    });
    // The drag is live, so a missing line is the strip's refusal.
    expect(useEpicDndStore.getState().activeSource).not.toBeNull();
    return {
      release: () => {
        act(() => {
          fireEvent.pointerUp(source, pointer);
        });
      },
    };
  }

  beforeEach(() => {
    __resetTabNavigationControllerForTesting();
    resetTabDetachHandler();
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    seedTabs();
    installStripGeometry();
  });

  afterEach(() => {
    cleanup();
    resetTabDetachHandler();
    vi.restoreAllMocks();
    useLayoutStore.setState({ ...DEFAULT_LAYOUT_SNAPSHOT });
    useTabsStore.setState(useTabsStore.getInitialState(), true);
    useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  });

  it("opens the tile at the line in Tabs only", async () => {
    const drag = await dragTileOntoRow("layered", IN_BAND);
    expect(useEpicDndStore.getState().headerStripDropIndex).toBe(2);

    drag.release();

    const order = useTabsStore.getState().stripOrder.map((ref) => ref.id);
    expect(order).toHaveLength(4);
    expect([order[0], order[1], order[3]]).toEqual([
      "e-alpha",
      "e-beta",
      "e-gamma",
    ]);
  });

  it("draws no line and opens nothing in By project", async () => {
    const drag = await dragTileOntoRow("project", IN_BAND);
    expect(useEpicDndStore.getState().headerStripDropIndex).toBeNull();
    expect(screen.queryByTestId("tab-drop-indicator")).toBeNull();
    const before = useTabsStore.getState().items;

    drag.release();

    expect(useTabsStore.getState().items).toEqual(before);
  });

  it("does not tear the tile off when that release is at the window's edge", async () => {
    const requestOpen = vi.fn();
    publishTabDetachHandler({ isAvailable: true, requestOpen });
    const drag = await dragTileOntoRow("project", AT_EDGE_X);
    const before = useTabsStore.getState().items;

    drag.release();

    expect(requestOpen).not.toHaveBeenCalled();
    expect(useTabsStore.getState().items).toEqual(before);
  });
});
