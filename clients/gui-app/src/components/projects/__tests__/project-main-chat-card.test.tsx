/**
 * Starting a project's main chat, from the card and from Settings, through the
 * real picker, create mutation, router and stores. Only each computer's RPC
 * transport is faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hostBinding = vi.hoisted(() => ({
  current: null as { readonly hostClient: unknown } | null,
  /** Each computer's own client. */
  clients: new Map<string, unknown>(),
}));

vi.mock("@/lib/host/runtime", () => ({
  useHostBinding: () => hostBinding.current,
  useHostClient: () => hostBinding.current?.hostClient,
  useHostRuntimeClient: () => hostBinding.current?.hostClient,
}));
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "mock-local",
  useDerivedEffectiveHostId: () => "mock-local",
}));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: (hostId: string | null) =>
    hostId === null ? null : (hostBinding.clients.get(hostId) ?? null),
}));
vi.mock("@/hooks/host/use-host-credential-refusal", () => ({
  useHostCredentialRefusal: () => null,
}));
vi.mock("@/hooks/host/use-addressable-host-id", () => ({
  useAddressableHostId: () => "mock-local",
}));
vi.mock("@/hooks/host/use-host-directory-list-query", () => {
  const useHostDirectoryList = () => ({
    data: [
      { hostId: "mock-local", label: "Laptop" },
      { hostId: "mock-remote", label: "Studio" },
    ],
  });
  return {
    useHostDirectoryList,
    useHostDirectoryListQuery: useHostDirectoryList,
  };
});
vi.mock("@/hooks/providers/use-providers-list-query", () => ({
  useProvidersList: () => ({
    data: { providers: [] },
    isPending: false,
    isError: false,
  }),
  useProvidersListForClient: () => ({
    data: { providers: [] },
    isPending: false,
    isError: false,
  }),
}));
vi.mock("@/stores/tabs/use-system-tab-modal", () => ({
  useSystemTabModalActions: () => ({
    openSettings: vi.fn(),
    openHistory: vi.fn(),
    close: vi.fn(),
    setSection: vi.fn(),
  }),
}));
vi.mock("@/components/settings/host-scope/use-host-options", async () => {
  const { hostOptionsFixture } =
    await import("@/components/settings/host-scope/host-scope-fixture");
  return { useHostOptions: () => hostOptionsFixture({ hosts: [] }) };
});
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { toast } from "sonner";
import {
  HostRpcError,
  type RequestOfMethod,
  type ResponseOfMethod,
} from "@traycer-clients/shared/host-transport/host-messenger";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import {
  mockLocalHostEntry,
  mockRemoteHostEntry,
} from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import type { HostDirectoryEntry } from "@traycer-clients/shared/host-client/host-directory";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import { ALL_PERMISSION_MODES } from "@traycer/protocol/persistence/epic/foundation";
import { SurfaceActivityProvider } from "@/components/home/composer/surface-activity-context";
import { ProjectMainChatCard } from "@/components/projects/project-main-chat-card";
import { ProjectMainChatSettings } from "@/components/projects/project-main-chat-settings";
import { buildChatRunSettings } from "@/lib/composer/chat-run-settings";
import { TooltipProvider } from "@/components/ui/tooltip";
import { hostRpcRegistry, type HostRpcRegistry } from "@/lib/host";
import { createHostQueryInvalidator } from "@/lib/host/query-invalidator";
import { hostRpcSchedulingPolicy } from "@/lib/host-rpc-policy/host-method-policy-table";
import {
  projectFixture,
  taskFixtures,
} from "@/lib/projects/__tests__/project-fixtures";
import { resetEpicExistencePollForTests } from "@/lib/epics/epic-existence-poll";
import {
  clearSessionCreatedEpics,
  wasEpicCreatedThisSession,
} from "@/lib/epics/session-created-epics";
import {
  PROJECT_TASKS_MAX_COUNT,
  type Project,
} from "@/lib/projects/project-model";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";
import { createAppQueryClient } from "@/lib/query-client";
import { harnessRow } from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import {
  selectEpicRunSettingsEntry,
  useComposerRunSettingsStore,
} from "@/stores/composer/composer-run-settings-store";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useTabsStore } from "@/stores/tabs/store";

const queryClients: QueryClient[] = [];

type CreateRequest = RequestOfMethod<HostRpcRegistry, "epic.create">;
type CreateResponse = ResponseOfMethod<HostRpcRegistry, "epic.create">;
type ContextsResponse = ResponseOfMethod<
  HostRpcRegistry,
  "epic.getTaskContexts"
>;

const CREATED: CreateResponse = {
  roomInfo: null,
  task: null,
  initialTurnStarted: null,
};

/** What the computers answer, and every create that reached one. */
const host: {
  creates: { readonly hostId: string; readonly request: CreateRequest }[];
  create: () => CreateResponse | Promise<CreateResponse>;
  contexts: (taskId: string) => ContextsResponse;
} = {
  creates: [],
  create: () => CREATED,
  contexts: () => ({ tasks: {} }),
};

/** A create the computer has not answered yet. */
function heldCreate(): { answer(): Promise<void> } {
  let resolve: (response: CreateResponse) => void = () => undefined;
  const response = new Promise<CreateResponse>((done) => {
    resolve = done;
  });
  host.create = () => response;
  return {
    answer: async () => {
      await act(async () => {
        resolve(CREATED);
        await response;
      });
    },
  };
}

function rpcError(
  code: "RPC_ERROR" | "E_IDEMPOTENCY_OUTCOME_UNKNOWN",
): HostRpcError {
  return new HostRpcError({
    code,
    message: "no answer",
    requestId: "req-create",
    method: "epic.create",
    fatalDetails: null,
  });
}

function computer(
  queryClient: QueryClient,
  entry: HostDirectoryEntry,
  model: { readonly slug: string; readonly label: string },
) {
  let requests = 0;
  const spine = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    schedulingPolicy: hostRpcSchedulingPolicy,
    invalidator: createHostQueryInvalidator(queryClient),
    findHostById: (hostId) => (hostId === entry.hostId ? entry : null),
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => `req-${String(++requests)}`,
      handlers: {
        "agent.gui.listHarnesses": () => ({
          harnesses: [
            harnessRow("claude", {
              label: "Claude",
              supportedPermissionModes: [...ALL_PERMISSION_MODES],
            }),
          ],
        }),
        "agent.gui.listModels": (params) => ({
          harnessId: params.harnessId,
          models: [
            {
              harnessId: params.harnessId,
              slug: model.slug,
              label: model.label,
              description: null,
              contextWindow: null,
              maxOutputTokens: null,
              defaultReasoningEffort: "max",
              supportedReasoningEfforts: [
                { id: "max", label: "Max", description: null },
              ],
              defaultServiceTier: null,
              supportedServiceTiers: [],
              deprecationNotice: null,
              metadata: {},
            },
          ],
        }),
        "agent.gui.listCommands": (params) => ({
          harnessId: params.harnessId,
          commands: [],
        }),
        "epic.create": (request) => {
          host.creates.push({ hostId: entry.hostId, request });
          return host.create();
        },
        "epic.getTaskContexts": (params) => host.contexts(params.taskIds[0]),
      },
    }),
  });
  spine.setRequestContext(
    createRequestContextFixture({ origin: "renderer", bearerToken: "tok-1" }),
  );
  const client = spine.createRequester(entry);
  hostBinding.clients.set(entry.hostId, client);
  return client;
}

/** The current computer and another, each with a model of its own. */
function computers(): QueryClient {
  const queryClient = createAppQueryClient();
  queryClients.push(queryClient);
  const current = computer(queryClient, mockLocalHostEntry, {
    slug: "opus-max",
    label: "Opus Max",
  });
  computer(queryClient, mockRemoteHostEntry, {
    slug: "sonnet-max",
    label: "Sonnet Max",
  });
  hostBinding.current = { hostClient: current };
  return queryClient;
}

function folder(hostId: string, workspacePath: string) {
  return { hostId, workspacePath, name: workspacePath, repo: null };
}

const DEFAULTS = {
  harnessId: "claude" as const,
  model: "opus-max",
  reasoningEffort: "max",
  permissionMode: "supervised" as const,
  worktreeByFolderKey: {},
};

const OLD_CHAT = {
  taskId: "task-old",
  chatId: "chat-old",
  hostId: "mock-local",
  startedAt: 1,
};
const OLD_TASK = {
  taskId: "task-old",
  title: "Main chat",
  addedAt: 1,
  startedByMainChat: false,
};

type Surface = "card" | "settings";

/** The part of the project's page that is on the screen. */
function ProjectPage(props: { readonly surface: Surface }) {
  const project = useProjectsStore((state) =>
    selectProject(state, "project-a"),
  );
  const tab = useProjectSurfaceStore((state) => state.page?.tab ?? null);
  if (project === null) return null;
  if (props.surface === "card") {
    return tab === "settings" ? null : (
      <ProjectMainChatCard project={project} />
    );
  }
  return <ProjectMainChatSettings project={project} />;
}

function renderPage(project: Project, surface: Surface) {
  useProjectsStore.setState({ projects: [project] });
  useProjectSurfaceStore
    .getState()
    .openProjectPage(project.id, surface === "card" ? "tasks" : "settings");
  const queryClient = computers();
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <SurfaceActivityProvider active>
          <TooltipProvider delayDuration={0}>
            <ProjectPage surface={surface} />
          </TooltipProvider>
        </SurfaceActivityProvider>
      </QueryClientProvider>
    ),
  });
  const history = createMemoryHistory({ initialEntries: ["/"] });
  const view = render(
    <RouterProvider
      router={createRouter({
        routeTree: rootRoute.addChildren(
          ["/", "/epics/$epicId", "/epics/$epicId/$tabId"].map((path) =>
            createRoute({
              getParentRoute: () => rootRoute,
              path,
              component: () => null,
            }),
          ),
        ),
        history,
      })}
    />,
  );
  return { user: userEvent.setup(), history, view };
}

async function renderCard(project: Project) {
  const page = renderPage(project, "card");
  await screen.findByRole("region", { name: "Main chat" });
  return page;
}

async function startButton(): Promise<HTMLButtonElement> {
  const button = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Start main chat",
  });
  await waitFor(() => {
    expect(button.disabled).toBe(false);
  });
  return button;
}

function storedProject(): Project {
  const project = selectProject(useProjectsStore.getState(), "project-a");
  if (project === null) throw new Error("expected the project");
  return project;
}

function onlyCreate() {
  expect(host.creates).toHaveLength(1);
  const [create] = host.creates;
  const chat = create.request.chat;
  if (chat === null || chat === undefined) throw new Error("expected a chat");
  return { ...create, chat, taskId: create.request.epic.id };
}

async function mainChatStarted(): Promise<void> {
  await waitFor(() => {
    expect(storedProject().mainChat?.taskId).toBe(
      host.creates.at(-1)?.request.epic.id,
    );
  });
}

function signIn(userId: string): void {
  useAuthStore.setState({
    status: "signed-in",
    profile: { userId, userName: userId, email: `${userId}@example.com` },
    contextMetadata: { userId, username: userId },
  });
}

function reset(): void {
  cleanup();
  for (const queryClient of queryClients.splice(0)) queryClient.clear();
  hostBinding.current = null;
  hostBinding.clients.clear();
  host.creates = [];
  host.create = () => CREATED;
  host.contexts = () => ({ tasks: {} });
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetEpicExistencePollForTests();
  clearSessionCreatedEpics();
  __resetTabNavigationControllerForTesting();
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ page: null });
  useEpicCanvasStore.setState(useEpicCanvasStore.getInitialState(), true);
  useTabsStore.setState(useTabsStore.getInitialState(), true);
  useAuthStore.setState(useAuthStore.getInitialState(), true);
  useComposerHarnessMemoryStore.getState().resetForTests();
  useComposerRunSettingsStore.getState().resetForTests();
}

beforeEach(() => {
  reset();
  signIn("user-1");
});

afterEach(reset);

describe("a project's main chat card", () => {
  it.each([
    {
      name: "an archived project",
      project: projectFixture({ archived: true }),
    },
    {
      name: "a project that has a main chat",
      project: projectFixture({
        mainChat: {
          taskId: "task-main",
          chatId: "chat-main",
          hostId: "mock-local",
          startedAt: 1,
        },
      }),
    },
  ])("draws nothing for $name", ({ project }) => {
    const { view } = renderPage(project, "card");

    expect(screen.queryByRole("region", { name: "Main chat" })).toBeNull();
    expect(view.container.textContent).toBe("");
  });

  it("offers each computer the project has folders on once, and cannot start on one it cannot reach", async () => {
    const { user } = await renderCard(
      projectFixture({
        folders: [
          folder("mock-remote", "/srv/site"),
          folder("mock-remote", "/srv/api"),
          folder("host-c", "/srv/other"),
        ],
        defaults: DEFAULTS,
      }),
    );
    const start = await startButton();

    await user.click(screen.getByRole("combobox", { name: "Computer" }));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Studio", "Another computer"]);
    await user.click(screen.getByRole("option", { name: "Another computer" }));

    expect(start.disabled).toBe(true);
  });

  it.each([
    {
      name: "the current computer where the project has folders on it",
      folders: [
        folder("mock-remote", "/srv/site"),
        folder("mock-local", "/work/app"),
      ],
    },
    {
      name: "the current computer where the project has no folder",
      folders: [],
    },
  ])("starts on $name, with the project's defaults", async ({ folders }) => {
    const { user } = await renderCard(
      projectFixture({ folders, defaults: DEFAULTS }),
    );

    await user.click(await startButton());
    await mainChatStarted();

    const { hostId, taskId } = onlyCreate();
    expect(hostId).toBe("mock-local");
    expect(
      selectEpicRunSettingsEntry(
        useComposerRunSettingsStore.getState(),
        taskId,
        hostId,
      )?.settings,
    ).toMatchObject({
      harnessId: "claude",
      model: "opus-max",
      reasoningEffort: "max",
      permissionMode: "supervised",
    });
  });

  it("seeds from, and lists the models of, the computer picked", async () => {
    const remember = (
      hostId: string,
      model: string,
      permissionMode: "supervised" | "full_access",
    ): void => {
      useComposerRunSettingsStore.getState().setGlobalRunSettings(
        hostId,
        buildChatRunSettings({
          selection: {
            harnessId: "claude",
            modelSlug: model,
            profileId: null,
          },
          permission: permissionMode,
          reasoning: "max",
          serviceTier: "",
          ultracode: false,
        }),
        1,
      );
    };
    remember(mockLocalHostEntry.hostId, "opus-max", "supervised");
    remember(mockRemoteHostEntry.hostId, "sonnet-max", "full_access");
    const { user } = await renderCard(
      projectFixture({
        folders: [
          folder("mock-local", "/work/app"),
          folder("mock-remote", "/srv/site"),
        ],
      }),
    );
    await screen.findByRole("button", { name: /Opus Max/ });

    await user.click(screen.getByRole("combobox", { name: "Computer" }));
    await user.click(screen.getByRole("option", { name: "Studio" }));
    await screen.findByRole("button", { name: /Sonnet Max/ });
    await user.click(await startButton());

    await mainChatStarted();

    const { hostId, taskId } = onlyCreate();
    expect(hostId).toBe("mock-remote");
    expect(
      selectEpicRunSettingsEntry(
        useComposerRunSettingsStore.getState(),
        taskId,
        hostId,
      )?.settings,
    ).toMatchObject({ model: "sonnet-max", permissionMode: "full_access" });
  });

  it.each([
    {
      startTasksAutomatically: true,
      line: "Tasks it starts begin on their own, up to 6 an hour, and use your provider plan.",
    },
    {
      startTasksAutomatically: false,
      line: "Tasks it starts wait for you to start them, and use your provider plan.",
    },
  ])(
    "says what its tasks do with the switch at $startTasksAutomatically",
    async ({ startTasksAutomatically, line }) => {
      await renderCard(projectFixture({ startTasksAutomatically }));

      expect(screen.getByText(line)).toBeTruthy();
    },
  );
});

describe("starting a project's main chat", () => {
  it.each([
    {
      where: "in the project's folders on that computer, without a worktree",
      folders: [
        folder("mock-local", "/work/app"),
        folder("mock-remote", "/srv/site"),
        folder("mock-local", "/work/docs"),
      ],
      paths: ["/work/app", "/work/docs"],
    },
    {
      where: "with no folder when the project has none",
      folders: [],
      paths: [],
    },
  ])("creates one empty chat $where", async ({ folders, paths }) => {
    const { user, history } = await renderCard(
      projectFixture({ folders, defaults: DEFAULTS }),
    );

    await user.click(await startButton());
    await mainChatStarted();

    const { request, chat, taskId } = onlyCreate();
    expect(request.epic.title).toBe("Main chat");
    expect(chat).toMatchObject({
      title: "Main chat",
      hostId: "mock-local",
      initialMessage: null,
    });
    expect(request.workspaces).toEqual(
      paths.map((workspacePath) => ({ workspacePath })),
    );
    expect(chat.worktreeIntent).toEqual(
      paths.length === 0
        ? null
        : {
            entries: paths.map((workspacePath, index) => ({
              kind: "local",
              workspacePath,
              repoIdentifier: null,
              isPrimary: index === 0,
            })),
          },
    );
    expect(storedProject().mainChat).toMatchObject({
      taskId,
      chatId: chat.chatId,
      hostId: "mock-local",
    });
    expect(storedProject().tasks).toMatchObject([
      { taskId, title: "Main chat" },
    ]);
    await waitFor(() => {
      expect(history.location.pathname).toMatch(
        new RegExp(`^/epics/${taskId}/`),
      );
    });
    expect(history.location.search).toContain(chat.chatId);
    expect(wasEpicCreatedThisSession(taskId)).toBe(true);
  });

  it("makes it the main chat and opens it only once the computer has created it", async () => {
    const held = heldCreate();
    const { user, history } = await renderCard(
      projectFixture({ defaults: DEFAULTS }),
    );

    await user.click(await startButton());
    await waitFor(() => {
      expect(host.creates).toHaveLength(1);
    });
    expect(storedProject().mainChat).toBeNull();
    expect(history.location.pathname).toBe("/");

    await held.answer();

    await mainChatStarted();
    await waitFor(() => {
      expect(history.location.pathname).toMatch(/^\/epics\//);
    });
  });

  it("starts one for two clicks in a row", async () => {
    const held = heldCreate();
    await renderCard(projectFixture({ defaults: DEFAULTS }));
    const button = await startButton();

    act(() => {
      button.click();
      button.click();
    });
    await held.answer();
    await mainChatStarted();

    expect(host.creates).toHaveLength(1);
  });

  it("is still starting after the tab is left and reopened, and cannot start a second", async () => {
    const held = heldCreate();
    const { user } = await renderCard(projectFixture({ defaults: DEFAULTS }));
    await user.click(await startButton());

    act(() => {
      useProjectSurfaceStore
        .getState()
        .openProjectPage("project-a", "settings");
    });
    expect(screen.queryByRole("region", { name: "Main chat" })).toBeNull();
    act(() => {
      useProjectSurfaceStore.getState().openProjectPage("project-a", "tasks");
    });

    const again = screen.getByRole<HTMLButtonElement>("button", {
      name: /Start main chat/,
    });
    expect(again.disabled).toBe(true);
    fireEvent.click(again);
    await held.answer();
    await mainChatStarted();
    expect(host.creates).toHaveLength(1);
  });

  it.each([
    {
      left: "the page",
      leave: () => {
        useProjectSurfaceStore.getState().closeProjectPage();
      },
    },
    {
      left: "the tab",
      leave: () => {
        useProjectSurfaceStore
          .getState()
          .openProjectPage("project-a", "settings");
      },
    },
  ])(
    "does not pull someone who has left $left into the chat",
    async ({ leave }) => {
      const held = heldCreate();
      const { user, history } = await renderCard(
        projectFixture({ defaults: DEFAULTS }),
      );
      await user.click(await startButton());

      act(leave);
      await held.answer();
      await mainChatStarted();

      expect(history.location.pathname).toBe("/");
    },
  );

  it("takes a task whose answer was lost, once the computer says it exists", async () => {
    host.create = () => {
      throw rpcError("E_IDEMPOTENCY_OUTCOME_UNKNOWN");
    };
    host.contexts = (taskId) => ({
      tasks: {
        [taskId]: {
          status: "found",
          task: {
            epic: {
              light: {
                id: taskId,
                title: "Main chat",
                initialUserPrompt: "",
                ticketCount: 0,
                specCount: 0,
                storyCount: 0,
                reviewCount: 0,
                status: "todo",
                createdAt: 0,
                updatedAt: 0,
                createdBy: "user-1",
                version: "1.0.0",
              },
              permission: null,
              repos: [],
              workspaces: [],
              roomInfo: null,
            },
            pinned: false,
          },
        },
      },
    });
    const { user } = await renderCard(projectFixture({ defaults: DEFAULTS }));

    await user.click(await startButton());

    await mainChatStarted();
    expect(wasEpicCreatedThisSession(onlyCreate().taskId)).toBe(true);
  });

  /** The card is back as it was, and nothing remembers a task. */
  async function expectNothingStarted(): Promise<void> {
    await startButton();
    expect(
      screen.getByRole<HTMLButtonElement>("combobox", { name: "Computer" })
        .disabled,
    ).toBe(false);
    const { taskId, hostId } = onlyCreate();
    expect(storedProject().mainChat).toBeNull();
    expect(storedProject().tasks).toEqual([]);
    expect(wasEpicCreatedThisSession(taskId)).toBe(false);
    expect(
      selectEpicRunSettingsEntry(
        useComposerRunSettingsStore.getState(),
        taskId,
        hostId,
      ),
    ).toBeNull();
  }

  it.each([
    {
      failure: "the computer refuses the create",
      create: (): CreateResponse => ({
        ...CREATED,
        refusal: {
          kind: "local-store-unavailable",
          message: "The store is in use.",
          remedy: "Stop the other host.",
        },
      }),
    },
    {
      failure: "the create is rejected",
      create: (): CreateResponse => {
        throw rpcError("RPC_ERROR");
      },
    },
    {
      failure: "the account changes while it is being created",
      create: (): CreateResponse => {
        signIn("user-2");
        return CREATED;
      },
    },
  ])("leaves the project as it was when $failure", async ({ create }) => {
    host.create = create;
    const { user, history } = await renderCard(
      projectFixture({ defaults: DEFAULTS }),
    );

    await user.click(await startButton());
    await waitFor(() => {
      expect(host.creates).toHaveLength(1);
    });

    await expectNothingStarted();
    expect(history.location.pathname).toBe("/");
  });

  it("leaves the project as it was when the answer is lost and the task never turns up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    host.create = () => {
      throw rpcError("E_IDEMPOTENCY_OUTCOME_UNKNOWN");
    };
    let asked = 0;
    host.contexts = (taskId) => {
      asked += 1;
      return { tasks: { [taskId]: { status: "confirmed-absent" } } };
    };
    await renderCard(projectFixture({ defaults: DEFAULTS }));

    fireEvent.click(await startButton());
    await waitFor(() => {
      expect(asked).toBeGreaterThan(0);
    });
    await act(() => vi.advanceTimersByTimeAsync(61_000));

    await expectNothingStarted();
  });

  const FULL_LINE = "This project is full. Remove a task from it first.";

  /** As many tasks as a project holds, the old main chat's among them. */
  function fillProject(): void {
    useProjectsStore.setState((state) => ({
      projects: state.projects.map((project) => ({
        ...project,
        tasks: [
          ...project.tasks,
          ...taskFixtures(PROJECT_TASKS_MAX_COUNT - project.tasks.length),
        ],
      })),
    }));
  }

  it.each([
    { from: "the card", surface: "card" as const, mainChat: null },
    { from: "Settings", surface: "settings" as const, mainChat: OLD_CHAT },
  ])(
    "cannot be started from $from on a full project, and says why",
    async ({ surface, mainChat }) => {
      const { user } = renderPage(
        projectFixture({ defaults: DEFAULTS, tasks: [OLD_TASK], mainChat }),
        surface,
      );
      if (mainChat !== null) {
        await user.click(
          await screen.findByRole("button", { name: "Start a new one" }),
        );
      }
      const start = await startButton();
      expect(screen.queryByText(FULL_LINE)).toBeNull();

      act(fillProject);

      expect(screen.getByText(FULL_LINE)).toBeTruthy();
      expect(start.disabled).toBe(true);
    },
  );

  it("creates no task when the project filled up before the button said so", async () => {
    const error = vi.spyOn(toast, "error");
    await renderCard(projectFixture({ defaults: DEFAULTS }));
    const button = await startButton();

    // One act: the click lands before the card draws the project as full.
    await act(async () => {
      fillProject();
      button.click();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(error).toHaveBeenCalledWith(FULL_LINE);
    });
    expect(host.creates).toEqual([]);
    expect(storedProject().mainChat).toBeNull();
  });

  it("says the new task exists when the project fills up while it is being created", async () => {
    const error = vi.spyOn(toast, "error");
    const held = heldCreate();
    const { user, history } = await renderCard(
      projectFixture({ defaults: DEFAULTS }),
    );
    await user.click(await startButton());

    act(fillProject);
    await held.answer();

    await waitFor(() => {
      expect(error).toHaveBeenCalledWith(
        "This project couldn't take the main chat.",
        { description: 'It is in your tasks as "Main chat".' },
      );
    });
    expect(storedProject().mainChat).toBeNull();
    expect(history.location.pathname).toBe("/");
    // The task itself was created, so it stays remembered.
    expect(wasEpicCreatedThisSession(onlyCreate().taskId)).toBe(true);
  });

  const OTHER_CHAT = {
    taskId: "task-other",
    chatId: "chat-other",
    hostId: "mock-local",
    startedAt: 2,
  };

  it.each([
    { from: "the card", surface: "card" as const, mainChat: null },
    { from: "Settings", surface: "settings" as const, mainChat: OLD_CHAT },
  ])(
    "does not replace a main chat set elsewhere while one started from $from was being created",
    async ({ surface, mainChat }) => {
      const error = vi.spyOn(toast, "error");
      const held = heldCreate();
      const { user, history } = renderPage(
        projectFixture({
          defaults: DEFAULTS,
          tasks: mainChat === null ? [] : [OLD_TASK],
          mainChat,
        }),
        surface,
      );
      if (mainChat !== null) {
        await user.click(
          await screen.findByRole("button", { name: "Start a new one" }),
        );
      }
      await user.click(await startButton());

      act(() => {
        useProjectsStore.getState().setProjectMainChat({
          projectId: "project-a",
          mainChat: OTHER_CHAT,
          title: "Main chat",
          now: 2,
        });
      });
      await held.answer();

      await waitFor(() => {
        expect(error).toHaveBeenCalledWith(
          "This project already has a new main chat.",
          {
            description:
              'The one you just started is in your tasks as "Main chat".',
          },
        );
      });
      expect(storedProject().mainChat).toEqual(OTHER_CHAT);
      expect(history.location.pathname).toBe("/");
    },
  );
});

describe("starting a new main chat from Settings", () => {
  const HAS_CHAT = projectFixture({
    defaults: DEFAULTS,
    tasks: [OLD_TASK],
    mainChat: OLD_CHAT,
  });

  function newChatButton(): HTMLElement | null {
    return screen.queryByRole("button", { name: "Start a new one" });
  }

  async function openControls(project: Project) {
    const page = renderPage(project, "settings");
    await page.user.click(
      await screen.findByRole("button", { name: "Start a new one" }),
    );
    return page;
  }

  it("replaces the old chat, keeping its task filed", async () => {
    const held = heldCreate();
    const { user } = await openControls(HAS_CHAT);
    expect(newChatButton()).toBeNull();

    await user.click(await startButton());
    await waitFor(() => {
      expect(host.creates).toHaveLength(1);
    });
    // The old one is the main chat until the new one exists.
    expect(storedProject().mainChat).toEqual(OLD_CHAT);
    await held.answer();
    await mainChatStarted();

    expect(storedProject().tasks.map((task) => task.taskId)).toEqual([
      "task-old",
      onlyCreate().taskId,
    ]);
    await waitFor(() => {
      expect(newChatButton()).not.toBeNull();
    });
    expect(
      screen.queryByRole("button", { name: "Start main chat" }),
    ).toBeNull();
  });

  it("changes nothing on Cancel", async () => {
    const { user } = await openControls(HAS_CHAT);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("button", { name: "Start main chat" }),
    ).toBeNull();
    expect(newChatButton()).not.toBeNull();
    expect(storedProject()).toEqual(HAS_CHAT);
    expect(host.creates).toEqual([]);
  });

  it("keeps the old chat when the new one fails, with the controls ready to try again", async () => {
    host.create = () => {
      throw rpcError("RPC_ERROR");
    };
    const { user } = await openControls(HAS_CHAT);

    await user.click(await startButton());
    await waitFor(() => {
      expect(host.creates).toHaveLength(1);
    });

    await startButton();
    expect(storedProject()).toEqual(HAS_CHAT);
  });

  it("takes the new chat when the old one was removed while it was being created", async () => {
    const held = heldCreate();
    const { user } = await openControls(HAS_CHAT);
    await user.click(await startButton());

    act(() => {
      useProjectsStore.getState().forgetProjectMainChat({
        taskId: OLD_CHAT.taskId,
        chatId: null,
        hostId: null,
        now: 2,
      });
    });
    expect(storedProject().mainChat).toBeNull();
    await held.answer();

    await mainChatStarted();
  });

  it("is not offered for an archived project", async () => {
    renderPage({ ...HAS_CHAT, archived: true }, "settings");

    await screen.findByRole("region", { name: "Main chat" });

    expect(newChatButton()).toBeNull();
  });
});
