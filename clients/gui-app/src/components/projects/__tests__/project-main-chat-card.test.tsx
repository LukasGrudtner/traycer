/**
 * The card that starts a project's main chat, through the real picker, catalog
 * queries and stores. Only the computer's RPC transport is faked.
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
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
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
import { buildChatRunSettings } from "@/lib/composer/chat-run-settings";
import { TooltipProvider } from "@/components/ui/tooltip";
import { hostRpcRegistry, type HostRpcRegistry } from "@/lib/host";
import { createHostQueryInvalidator } from "@/lib/host/query-invalidator";
import { hostRpcSchedulingPolicy } from "@/lib/host-rpc-policy/host-method-policy-table";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { Project } from "@/lib/projects/project-model";
import { createAppQueryClient } from "@/lib/query-client";
import { harnessRow } from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";

const queryClients: QueryClient[] = [];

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

interface Start {
  readonly hostId: string;
  readonly settings: ChatRunSettings;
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

function renderCard(project: Project) {
  const queryClient = computers();
  const started: Start[] = [];
  const view = render(
    <QueryClientProvider client={queryClient}>
      <SurfaceActivityProvider active>
        <TooltipProvider delayDuration={0}>
          <ProjectMainChatCard
            project={project}
            onStart={(start) => started.push(start)}
          />
        </TooltipProvider>
      </SurfaceActivityProvider>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), started, view };
}

async function startButton(): Promise<HTMLButtonElement> {
  const button = screen.getByRole<HTMLButtonElement>("button", {
    name: "Start main chat",
  });
  await waitFor(() => {
    expect(button.disabled).toBe(false);
  });
  return button;
}

beforeEach(() => {
  useComposerHarnessMemoryStore.getState().resetForTests();
  useComposerRunSettingsStore.getState().resetForTests();
});

afterEach(() => {
  cleanup();
  for (const queryClient of queryClients.splice(0)) queryClient.clear();
  hostBinding.current = null;
  hostBinding.clients.clear();
  useComposerHarnessMemoryStore.getState().resetForTests();
  useComposerRunSettingsStore.getState().resetForTests();
});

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
    const { view } = renderCard(project);

    expect(view.container.innerHTML).toBe("");
  });

  it("offers each computer the project has folders on once, and starts on the one picked", async () => {
    const { user, started } = renderCard(
      projectFixture({
        folders: [
          folder("mock-remote", "/srv/site"),
          folder("mock-remote", "/srv/api"),
          folder("host-c", "/srv/other"),
        ],
        defaults: DEFAULTS,
      }),
    );

    await user.click(screen.getByRole("combobox", { name: "Computer" }));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Studio", "Another computer"]);
    await user.click(screen.getByRole("option", { name: "Another computer" }));
    await user.click(await startButton());

    expect(started.map((start) => start.hostId)).toEqual(["host-c"]);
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
    const { user, started } = renderCard(
      projectFixture({ folders, defaults: DEFAULTS }),
    );

    await user.click(await startButton());

    expect(started.map((start) => start.hostId)).toEqual(["mock-local"]);
    expect(started[0].settings).toMatchObject({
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
    const { user, started } = renderCard(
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

    expect(started.map((start) => start.hostId)).toEqual(["mock-remote"]);
    expect(started[0].settings).toMatchObject({
      model: "sonnet-max",
      permissionMode: "full_access",
    });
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
    ({ startTasksAutomatically, line }) => {
      renderCard(projectFixture({ startTasksAutomatically }));

      expect(screen.getByText(line)).toBeTruthy();
    },
  );
});
