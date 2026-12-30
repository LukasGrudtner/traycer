/**
 * One computer and one account for the suites that start a task from code. Only
 * the computer's RPC transport, the create command, the organization object and
 * Web Locks are faked; the stores and everything that reads them are real.
 */
import { QueryClient } from "@tanstack/react-query";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { mockLocalHostEntry } from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import {
  HostRpcError,
  type RequestOfMethod,
  type ResponseOfMethod,
} from "@traycer-clients/shared/host-transport/host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type { OrganizationAction } from "@traycer/protocol/host/organization/contracts";
import type {
  LabelDefinition,
  TaskLabel,
} from "@traycer/protocol/host/organization/schemas";
import { ALL_PERMISSION_MODES } from "@traycer/protocol/persistence/epic/foundation";
import type {
  WorktreeBindingSelectorRowV12,
  WorktreeWorkspaceSummaryV15,
} from "@traycer/protocol/host/worktree-schemas";

import { hostRpcRegistry, type HostRpcRegistry } from "@/lib/host";
import { createHostQueryInvalidator } from "@/lib/host/query-invalidator";
import { hostRpcSchedulingPolicy } from "@/lib/host-rpc-policy/host-method-policy-table";
import { clearSessionCreatedEpics } from "@/lib/epics/session-created-epics";
import { testWritePress } from "@/lib/composer/__tests__/file-attachment-fixtures";
import { supplyMessageFiles } from "@/lib/composer/message-files";
import type { ProjectLabelAccess } from "@/lib/projects/project-labels";
import type { Project, ProjectFolder } from "@/lib/projects/project-model";
import {
  dismissProjectTaskStart,
  startProjectTask,
  type StartProjectTaskRequest,
} from "@/lib/projects/start-project-task";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { harnessRow } from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

export const HOST_ID = mockLocalHostEntry.hostId;
export const ACCOUNT_ID = "user-1";
export const COMPUTER = "Laptop";

export type CreateRequest = RequestOfMethod<HostRpcRegistry, "epic.create">;
export type CreateResponse = ResponseOfMethod<HostRpcRegistry, "epic.create">;
type ContextsResponse = ResponseOfMethod<
  HostRpcRegistry,
  "epic.getTaskContexts"
>;
type ModelsResponse = ResponseOfMethod<HostRpcRegistry, "agent.gui.listModels">;

export const CREATED: CreateResponse = {
  roomInfo: null,
  task: null,
  initialTurnStarted: null,
};

export const MAIN_CHAT_SETTINGS: ChatRunSettings = {
  harnessId: "claude",
  model: "opus-max",
  permissionMode: "full_access",
  reasoningEffort: "max",
  serviceTier: null,
  ultracode: false,
  agentMode: "regular",
  profileId: null,
};

/** A lost answer: the create may or may not have made its task. */
export function lostAnswer(): HostRpcError {
  return new HostRpcError({
    code: "E_IDEMPOTENCY_OUTCOME_UNKNOWN",
    message: "no answer",
    requestId: "req-create",
    method: "epic.create",
    fatalDetails: null,
  });
}

/** A refusal the computer is sure about. */
export function createError(message: string): HostRpcError {
  return new HostRpcError({
    code: "RPC_ERROR",
    message,
    requestId: "req-create",
    method: "epic.create",
    fatalDetails: null,
  });
}

export function gitSummary(
  workspacePath: string,
  overrides: Partial<WorktreeWorkspaceSummaryV15>,
): WorktreeWorkspaceSummaryV15 {
  return {
    workspacePath,
    isGitRepo: true,
    repoIdentifier: null,
    mainBranch: "development",
    worktrees: [
      {
        worktreePath: workspacePath,
        branch: "development",
        head: "abc123",
        isMain: true,
        isLocked: false,
      },
    ],
    scripts: null,
    repoBranchPrefix: { status: "absent" },
    resolvedAt: 1,
    presence: "present",
    ...overrides,
  };
}

export function plainSummary(
  workspacePath: string,
): WorktreeWorkspaceSummaryV15 {
  return gitSummary(workspacePath, {
    isGitRepo: false,
    mainBranch: null,
    worktrees: [],
  });
}

export function folder(
  workspacePath: string,
  name: string,
  repo: string | null,
): ProjectFolder {
  return {
    hostId: HOST_ID,
    workspacePath,
    name,
    repo: repo === null ? null : { owner: "acme", repo },
  };
}

export function model(slug: string): ModelsResponse["models"][number] {
  return {
    harnessId: "claude",
    slug,
    label: slug,
    description: null,
    contextWindow: null,
    maxOutputTokens: null,
    defaultReasoningEffort: "max",
    supportedReasoningEfforts: [{ id: "max", label: "Max", description: null }],
    defaultServiceTier: null,
    supportedServiceTiers: [],
    deprecationNotice: null,
    metadata: {},
  };
}

export function customLabel(labelId: string, name: string): LabelDefinition {
  return {
    labelId,
    ownerId: ACCOUNT_ID,
    name,
    color: "#8ab4f8",
    version: "1",
    kind: "custom",
    systemKey: null,
  };
}

/** What the computer is, and every request that changes something. */
export interface FakeComputer {
  client: HostClient<HostRpcRegistry>;
  queryClient: QueryClient;
  /** The method of every request that reached the computer. */
  requests: () => string[];
  /** Every create that was sent. */
  creates: CreateRequest[];
  create: (request: CreateRequest) => Promise<CreateResponse>;
  /** Whether asking about a task goes unanswered. */
  contextsFail: boolean;
  /** What the computer says about a task. */
  task: "exists" | "confirmed-absent" | "not-permitted" | "unknown";
  summaries: WorktreeWorkspaceSummaryV15[];
  listFails: boolean;
  /** The branches each folder has; `null` when they cannot be listed. */
  branches: string[] | null;
  /** The branches the computer names for the task's worktrees. */
  bindingBranches: string[];
  harnesses: ResponseOfMethod<
    HostRpcRegistry,
    "agent.gui.listHarnesses"
  >["harnesses"];
  models: string[];
  catalog: LabelDefinition[];
  taskLabels: Map<string, TaskLabel[]>;
  /** The organization commands sent, accepted or not. */
  commands: OrganizationAction[];
  refuses: (action: OrganizationAction) => boolean;
  /** How long a command takes to be answered; `null` for never. */
  answersAfter: (action: OrganizationAction) => number | null;
  /** Whether reading the labels goes unanswered. */
  viewHangs: boolean;
  organization: ProjectLabelAccess;
}

type FoundTask = Extract<
  ContextsResponse["tasks"][string],
  { readonly status: "found" }
>["task"];

function foundTask(taskId: string): FoundTask {
  return {
    epic: {
      light: {
        id: taskId,
        title: "Task",
        initialUserPrompt: "",
        ticketCount: 0,
        specCount: 0,
        storyCount: 0,
        reviewCount: 0,
        status: "todo",
        createdAt: 1,
        updatedAt: 1,
        createdBy: "someone",
        version: "1",
      },
      permission: null,
      repos: [],
      workspaces: [],
      roomInfo: null,
    },
  };
}

function bindingRow(branch: string): WorktreeBindingSelectorRowV12 {
  return {
    hostId: HOST_ID,
    runningDir: `/worktrees/${branch}`,
    workspacePath: "/work/app",
    worktreePath: `/worktrees/${branch}`,
    mode: "worktree",
    isGitRepo: true,
    repoIdentifier: null,
    branch,
    isPrimary: true,
    isImported: false,
    setupState: "not_required",
    disabledReason: null,
    sources: [],
    isGitResolvePending: false,
  };
}

function contexts(fake: FakeComputer, taskId: string): ContextsResponse {
  switch (fake.task) {
    case "exists":
      return {
        tasks: {
          [taskId]: {
            status: "found",
            task: { pinned: false, chatHostIds: [], ...foundTask(taskId) },
          },
        },
      };
    case "confirmed-absent":
      return { tasks: { [taskId]: { status: "confirmed-absent" } } };
    case "not-permitted":
      return {
        tasks: {
          [taskId]: {
            status: "unknown",
            reason: "not-found-or-not-permitted",
          },
        },
      };
    case "unknown":
      return { tasks: {} };
  }
}

function applyCommand(fake: FakeComputer, action: OrganizationAction): void {
  if (action.kind === "catalog") {
    const command = action.command;
    if (command.operation === "create") {
      fake.catalog = [
        ...fake.catalog,
        { ...customLabel(command.labelId, command.name), color: command.color },
      ];
    }
    if (command.operation === "update") {
      fake.catalog = fake.catalog.map((label) =>
        label.labelId === command.labelId
          ? { ...label, name: command.name, color: command.color }
          : label,
      );
    }
  }
  if (action.kind !== "labels") return;
  for (const operation of action.operations) {
    if (operation.operation !== "attach") continue;
    const definition = fake.catalog.find(
      (label) => label.labelId === operation.labelId,
    );
    if (definition === undefined) throw new Error("unknown label");
    fake.taskLabels.set(action.taskId, [
      ...(fake.taskLabels.get(action.taskId) ?? []),
      { ...definition, assignmentId: `assigned-${definition.labelId}` },
    ]);
  }
}

export function fakeComputer(): FakeComputer {
  const queryClient = new QueryClient();
  let requests = 0;
  const messenger = new MockHostMessenger<HostRpcRegistry>({
    registry: hostRpcRegistry,
    requestId: () => `req-${String(++requests)}`,
    handlers: {
      // For a create sent through the real mutation; `start` calls `create`.
      "epic.create": (request) => {
        fake.creates.push(request);
        return fake.create(request);
      },
      // The computer already has every file a message names.
      "drafts.findFiles": () => ({ missing: [], unread: [] }),
      "epic.getTaskContexts": (params) => {
        if (fake.contextsFail) throw new Error("The host did not answer.");
        return contexts(fake, params.taskIds[0]);
      },
      "worktree.listByWorkspacePaths": (params) => {
        if (fake.listFails) throw new Error("The host did not answer.");
        return {
          workspaces: fake.summaries.filter((summary) =>
            params.workspacePaths.includes(summary.workspacePath),
          ),
          scriptsAtRefs: [],
        };
      },
      "worktree.listBranches": () => {
        if (fake.branches === null) throw new Error("The host did not answer.");
        return {
          branches: fake.branches.map((name) => ({
            name,
            isCurrent: false,
            isRemoteOnly: false,
          })),
          uncommittedFileCount: 0,
        };
      },
      "worktree.listBindingsForEpic": () => ({
        folderlessCwd: null,
        rows: fake.bindingBranches.map(bindingRow),
      }),
      "agent.gui.listHarnesses": () => ({ harnesses: fake.harnesses }),
      "agent.gui.listModels": (params) => ({
        harnessId: params.harnessId,
        models: fake.models.map(model),
      }),
      "organization.read": async (params) => {
        if (fake.viewHangs) await new Promise<never>(() => undefined);
        return {
          catalog: fake.catalog,
          groups: { version: "0", groups: [], memberships: [] },
          appearances: [],
          taskLabels: Object.fromEntries(
            params.taskIds.map((taskId) => [
              taskId,
              { labels: fake.taskLabels.get(taskId) ?? [], removed: [] },
            ]),
          ),
          ready: true,
          authenticationRequired: false,
          pending: [],
          failures: [],
        };
      },
    },
  });
  const spine = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    schedulingPolicy: hostRpcSchedulingPolicy,
    invalidator: createHostQueryInvalidator(queryClient),
    findHostById: (hostId) => (hostId === HOST_ID ? mockLocalHostEntry : null),
    messenger,
  });
  spine.setRequestContext(
    createRequestContextFixture({ origin: "renderer", bearerToken: "tok-1" }),
  );
  const client = spine.createRequester(mockLocalHostEntry);
  const fake: FakeComputer = {
    client,
    queryClient,
    requests: () => messenger.calls.map((call) => call.method),
    creates: [],
    create: () => Promise.resolve(CREATED),
    task: "confirmed-absent",
    contextsFail: false,
    summaries: [],
    listFails: false,
    branches: ["release", "stable"],
    bindingBranches: [],
    harnesses: [
      harnessRow("claude", {
        label: "Claude",
        supportedPermissionModes: [...ALL_PERMISSION_MODES],
      }),
    ],
    models: ["opus-max"],
    catalog: [],
    taskLabels: new Map(),
    commands: [],
    refuses: () => false,
    answersAfter: () => 0,
    viewHangs: false,
    organization: {
      client,
      userId: ACCOUNT_ID,
      supported: true,
      command: async (action) => {
        fake.commands.push(action);
        const delay = fake.answersAfter(action);
        if (delay !== 0) {
          await new Promise<void>((resolve) => {
            if (delay !== null) window.setTimeout(resolve, delay);
          });
        }
        if (fake.refuses(action)) {
          throw new Error("The computer refused.");
        }
        applyCommand(fake, action);
        // The host's id for the command.
        return `command-${String(fake.commands.length)}`;
      },
    },
  };
  return fake;
}

export function request(
  overrides: Partial<StartProjectTaskRequest>,
): StartProjectTaskRequest {
  return {
    projectId: "project-a",
    mainChat: { taskId: "main-task", chatId: "main-chat", hostId: HOST_ID },
    messageId: "message-1",
    blockIndex: 0,
    title: "Add the export",
    brief: "Write the export.",
    branch: null,
    labelNames: [],
    folderNames: [],
    settings: MAIN_CHAT_SETTINGS,
    asked: "automatic",
    ...overrides,
  };
}

export function start(fake: FakeComputer, asked: StartProjectTaskRequest) {
  return startProjectTask(asked, {
    client: fake.client,
    createEpic: (input) => {
      fake.creates.push(input);
      return fake.create(input);
    },
    supplyFiles: ({ content, epicId, chatId, readKept }) =>
      supplyMessageFiles({
        content,
        target: { hostId: HOST_ID, client: fake.client, epicId, chatId },
        press: testWritePress().press,
        signal: null,
        readHeld: readKept,
        put: () => Promise.reject(new Error("no upload is expected")),
      }),
    queryClient: fake.queryClient,
    organization: fake.organization,
    computer: COMPUTER,
  });
}

export function dismiss(fake: FakeComputer, asked: StartProjectTaskRequest) {
  return dismissProjectTaskStart(asked, {
    client: fake.client,
    queryClient: fake.queryClient,
    organization: fake.organization,
    computer: COMPUTER,
  });
}

export function seedProject(overrides: Partial<Project>): void {
  useProjectsStore.setState({ projects: [projectFixture(overrides)] });
}

export function onlyCreate(fake: FakeComputer) {
  if (fake.creates.length !== 1) {
    throw new Error(`expected one create, got ${String(fake.creates.length)}`);
  }
  const chat = fake.creates[0].chat;
  if (chat === null || chat === undefined) throw new Error("expected a chat");
  return { request: fake.creates[0], chat };
}

export function resetStartTaskState(): void {
  clearSessionCreatedEpics();
  useProjectsStore.setState({ projects: [] });
  useAuthStore.setState(useAuthStore.getInitialState(), true);
  useSettingsStore.setState(useSettingsStore.getInitialState(), true);
  useComposerHarnessMemoryStore.getState().resetForTests();
  useComposerRunSettingsStore.getState().resetForTests();
  // After the resets, which are themselves written.
  window.localStorage.clear();
}

export function signIn(): void {
  useAuthStore.setState({
    status: "signed-in",
    profile: {
      userId: ACCOUNT_ID,
      userName: ACCOUNT_ID,
      email: `${ACCOUNT_ID}@example.com`,
    },
    contextMetadata: { userId: ACCOUNT_ID, username: ACCOUNT_ID },
  });
}
