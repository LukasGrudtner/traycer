/**
 * Starts the task one block of a main chat's reply asks for: at most one task
 * per block, however often and from however many windows it is asked.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import type { JsonContent } from "@traycer/protocol/common/registry";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import { v5 as uuidv5 } from "uuid";

import { addedBlocksThenPlainText } from "@/lib/composer/added-blocks";
import {
  FILE_ATTACHMENT_NODE_TYPE,
  type ComposerFileAttachmentAttrs,
} from "@/lib/composer/file-attachments";
import { sha256Hex } from "@/lib/composer/landing-image-store";
import {
  messageFilesRefusalText,
  sendableContent,
  type MessageFilesOutcome,
  type ReadHeldFile,
  type SendableContent,
} from "@/lib/composer/message-files";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import {
  createTaskWithFirstMessage,
  type CreateEpicCommand,
} from "@/lib/epics/create-task";
import {
  lookForEpic,
  pollEpicExistence,
  type EpicExistenceVerdict,
} from "@/lib/epics/epic-existence-poll";
import type { HostRpcRegistry } from "@/lib/host";
import { readLocalHostIdSnapshot } from "@/lib/host/local-host-id-snapshot";
import {
  buildProjectContextFile,
  type ProjectContextFile,
} from "@/lib/projects/project-context-file";
import {
  labelStartedTask,
  type ProjectLabelAccess,
} from "@/lib/projects/project-labels";
import { inTurn, unlessTaken } from "@/lib/projects/project-lock";
import {
  PROJECT_TASKS_MAX_COUNT,
  type Project,
} from "@/lib/projects/project-model";
import { buildStartedTaskBlock } from "@/lib/projects/started-task-block";
import { taskStartFolders } from "@/lib/projects/task-start-folders";
import { taskStartSettings } from "@/lib/projects/task-start-settings";
import { useAccountContextStore } from "@/stores/auth/account-context-store";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import {
  readTaskStart,
  writeTaskStart,
  type ProjectTaskStart,
  type ProjectTaskStartRecord,
} from "@/stores/projects/project-task-starts-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

/**
 * How long after a create was last possibly on its way its task may still be
 * unseen: the longest the host takes over its worktrees, with room to spare.
 */
const CREATE_SETTLE_MS = 150_000;

/** A title is a short name; more than this is cut. */
const TITLE_MAX_LENGTH = 200;

/** One namespace for each id derived from a request. */
const ID_NAMESPACES = {
  task: "6d1c2a4f-7b38-4c55-9a0e-2f4b8d91c7a3",
  chat: "a3f7e912-4d60-4b8a-8c1f-5e2a9b6d0c44",
  message: "c58b0d7e-19a2-4f36-b4d1-7a0e3c9f8251",
  contextFile: "7b1f4c02-9d3e-4a68-b5c7-1e0a6f2d8943",
  clientAction: "e2946b1a-8f05-4d7c-a3b9-0c61d7e5f438",
} as const;

/** One block of a main chat's reply asking for a task. */
export interface ProjectTaskRequest {
  readonly projectId: string;
  /** The chat whose reply asked, and the computer it is on. */
  readonly mainChat: {
    readonly taskId: string;
    readonly chatId: string;
    readonly hostId: string;
  };
  /** The reply that asked, and which of its blocks. */
  readonly messageId: string;
  readonly blockIndex: number;
  readonly title: string;
  readonly brief: string;
  /** `null`, or one that cannot name a branch, gets a generated name. */
  readonly branch: string | null;
  readonly labelNames: ReadonlyArray<string>;
  /** None named means every folder of the project on that computer. */
  readonly folderNames: ReadonlyArray<string>;
  /** The main chat's current run settings. */
  readonly settings: ChatRunSettings;
}

/**
 * Why a start is asked for, which is what it may do:
 * `click`, the person asked: it may make the task, try a failed or interrupted
 * request again, and finish a started one's filing and labels.
 * `automatic`, their own turn was just seen to finish: it may make the task,
 * only for a request with no record that the computer says made none.
 * `look`, the request is only being shown: it never makes a task, and does
 * nothing for a request with no record.
 * All three take a task an earlier call is found to have made and settle what
 * that call left open. A dismissed request is never tried again.
 * While another call holds the request, a `click` waits its turn and the other
 * two answer with where it stands.
 */
export type ProjectTaskAsked = "click" | "automatic" | "look";

export interface StartProjectTaskRequest extends ProjectTaskRequest {
  readonly asked: ProjectTaskAsked;
}

interface ProjectTaskServices {
  /** For the main chat's computer, `null` while it cannot be reached. */
  readonly client: HostClient<HostRpcRegistry> | null;
  readonly queryClient: QueryClient;
  readonly organization: ProjectLabelAccess | null;
  /** What the person calls that computer. */
  readonly computer: string;
}

interface StartProjectTaskServices extends ProjectTaskServices {
  readonly createEpic: CreateEpicCommand;
  /** Sees that the main chat's computer has a first message's files. */
  readonly supplyFiles: (input: {
    readonly content: JsonContent;
    readonly epicId: string;
    readonly chatId: string;
    readonly readKept: ReadHeldFile;
  }) => Promise<MessageFilesOutcome>;
}

type Started = Extract<ProjectTaskStart, { readonly status: "started" }>;

/** A request no create is being made for. */
type Idle = Extract<
  ProjectTaskStart,
  { readonly status: "failed" | "dismissed" }
>;

/** One call for one request, made while holding its lock. */
interface Attempt {
  readonly requestId: string;
  readonly request: ProjectTaskRequest;
  readonly asked: ProjectTaskAsked;
  readonly services: ProjectTaskServices;
  /** What was stored when the call began. */
  readonly record: ProjectTaskStartRecord | null;
  readonly taskId: string;
  readonly chatId: string;
  /** As it names the task, its chat and its filing. */
  readonly title: string;
}

/** What a create needs that is known without asking the computer. */
interface Allowed {
  readonly client: HostClient<HostRpcRegistry>;
  readonly project: Project;
  readonly userId: string;
}

export function projectTaskStartId(source: {
  readonly chatId: string;
  readonly messageId: string;
  readonly blockIndex: number;
}): string {
  return `${source.chatId}:${source.messageId}:${source.blockIndex}`;
}

/** The id of the message that carries a request's brief to its task. */
export function projectTaskMessageId(requestId: string): string {
  return uuidv5(requestId, ID_NAMESPACES.message);
}

/**
 * Resolves with where the request stands, or `null` for a `look` at a request
 * with no record; it never rejects.
 */
export function startProjectTask(
  request: StartProjectTaskRequest,
  services: StartProjectTaskServices,
): Promise<ProjectTaskStart | null> {
  // Without the lock, so that showing a request never holds off its start.
  if (
    request.asked === "look" &&
    readTaskStart(requestIdOf(request)) === null
  ) {
    return Promise.resolve(null);
  }
  return holdingRequest(request, request.asked, services, (attempt) =>
    startHoldingLock(attempt, services),
  );
}

/**
 * Sets a request aside for good, unless it turns out to have made its task:
 * that one is taken as started, at once or by a later call for the request.
 * Resolves with where the request then stands; it never rejects.
 */
export function dismissProjectTaskStart(
  request: ProjectTaskRequest,
  services: ProjectTaskServices,
): Promise<ProjectTaskStart> {
  return holdingRequest(request, "click", services, dismissHoldingLock);
}

function requestIdOf(request: ProjectTaskRequest): string {
  return projectTaskStartId({
    chatId: request.mainChat.chatId,
    messageId: request.messageId,
    blockIndex: request.blockIndex,
  });
}

async function holdingRequest<Stands extends ProjectTaskStart | null>(
  request: ProjectTaskRequest,
  asked: ProjectTaskAsked,
  services: ProjectTaskServices,
  act: (attempt: Attempt) => Promise<Stands>,
): Promise<Stands | ProjectTaskStart> {
  const requestId = requestIdOf(request);
  // What the person does is never dropped because a card was being looked at.
  const take = asked === "click" ? inTurn : unlessTaken;
  // Wrapped, so that a `null` answer is not read as the lock being taken.
  const done = await take(lockName(requestId), async () => ({
    stands: await act({
      requestId,
      request,
      asked,
      services,
      record: readTaskStart(requestId),
      taskId: uuidv5(requestId, ID_NAMESPACES.task),
      chatId: uuidv5(requestId, ID_NAMESPACES.chat),
      title: request.title
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, TITLE_MAX_LENGTH),
    }).catch(() => settleUnexpected(requestId)),
  }));
  if (done !== null) return done.stands;
  // Another window or an earlier call has it.
  return readTaskStart(requestId)?.start ?? { status: "starting" };
}

/** Something threw: a task already taken as started or set aside stays so. */
function settleUnexpected(requestId: string): ProjectTaskStart {
  const record = readTaskStart(requestId);
  const known = record?.start;
  if (known?.status === "started" || known?.status === "dismissed") {
    return known;
  }
  return settleFailed(
    requestId,
    "Something went wrong while starting the task.",
    (record?.createSentAt ?? null) === null ? null : Date.now(),
  );
}

function startHoldingLock(
  attempt: Attempt,
  services: StartProjectTaskServices,
): Promise<ProjectTaskStart | null> {
  const { asked, record } = attempt;
  const known = record?.start;
  if (known === undefined) {
    // Its record went while the lock was waited for.
    return asked === "look"
      ? Promise.resolve(null)
      : startAfresh(attempt, services);
  }
  if (known.status === "dismissed") return takeEarlier(attempt, known);
  const clicked = asked === "click";
  if (known.status === "started") {
    const complete = known.filed && known.failedLabels.length === 0;
    return complete || !clicked
      ? Promise.resolve(known)
      : completeStarted(attempt, known);
  }
  if (clicked) return startAfresh(attempt, services);
  return known.status === "failed"
    ? takeEarlier(attempt, known)
    : settleInterrupted(attempt);
}

function dismissHoldingLock(attempt: Attempt): Promise<ProjectTaskStart> {
  const { requestId, record } = attempt;
  if (record?.start.status === "started") {
    return Promise.resolve(record.start);
  }
  const dismissed: Idle = { status: "dismissed" };
  // Stored before the look, which may never be answered.
  save(requestId, {
    start: dismissed,
    createSentAt: record?.createSentAt ?? null,
    branchByPath: record?.branchByPath ?? {},
  });
  return takeEarlier(attempt, dismissed);
}

/** A request not being started still takes the task it turns out to have made. */
async function takeEarlier(
  attempt: Attempt,
  idle: Idle,
): Promise<ProjectTaskStart> {
  const { requestId, record } = attempt;
  const sentAt = record?.createSentAt ?? null;
  if (sentAt === null) return idle;
  const found = await look(attempt);
  if (found === "exists") return adopt(attempt, "unconfirmed");
  // Not there, and too long after for it still to be on its way.
  if (found === "absent" && Date.now() - sentAt >= CREATE_SETTLE_MS) {
    save(requestId, {
      start: idle,
      createSentAt: null,
      branchByPath: record?.branchByPath ?? {},
    });
  }
  return idle;
}

/** One look for the request's task. */
function look(attempt: Attempt): Promise<EpicExistenceVerdict> {
  const { client } = attempt.services;
  return client === null
    ? Promise.resolve("unknown")
    : lookForEpic(client, attempt.taskId);
}

/** Its window closed mid-way: look, and leave trying again to the person. */
async function settleInterrupted(attempt: Attempt): Promise<ProjectTaskStart> {
  const interrupted = "Traycer closed while this task was starting.";
  // With no create sent there is no task to look for.
  if ((attempt.record?.createSentAt ?? null) === null) {
    return fail(attempt, interrupted);
  }
  const userId = useAuthStore.getState().profile?.userId ?? null;
  const verdict = await pollEpicExistence({
    client: attempt.services.client,
    hostId: attempt.request.mainChat.hostId,
    epicId: attempt.taskId,
    isCurrent: () =>
      (useAuthStore.getState().profile?.userId ?? null) === userId,
  });
  if (verdict === "exists") return adopt(attempt, "unconfirmed");
  return fail(
    attempt,
    verdict === "absent"
      ? interrupted
      : `${interrupted} ${attempt.services.computer} cannot be checked yet.`,
  );
}

async function startAfresh(
  attempt: Attempt,
  services: StartProjectTaskServices,
): Promise<ProjectTaskStart> {
  const { requestId, record, taskId } = attempt;
  const createSentAt = record?.createSentAt ?? null;
  // An earlier attempt's task is taken before anything can refuse a new one.
  const earlier = createSentAt === null ? null : await look(attempt);
  if (earlier === "exists") return adopt(attempt, "unconfirmed");
  const allowed = allowedStart(attempt);
  if (typeof allowed === "string") return fail(attempt, allowed);
  const starting = {
    start: { status: "starting" },
    createSentAt,
    branchByPath: record?.branchByPath ?? {},
  } as const;
  if (!save(requestId, starting)) return storageFull();

  const existence = earlier ?? (await lookForEpic(allowed.client, taskId));
  if (existence === "exists") return adopt(attempt, "unconfirmed");
  const wait = whyNoCreateYet(attempt, existence);
  return wait === null
    ? createAllowed(attempt, allowed, services)
    : fail(attempt, wait);
}

/** Why a task not found may still be there, or `null` when it may be made. */
function whyNoCreateYet(
  attempt: Attempt,
  existence: EpicExistenceVerdict,
): string | null {
  const { asked, record } = attempt;
  const createSentAt = record?.createSentAt ?? null;
  // With a create perhaps sent, or no record and nobody asking, the task may
  // be there unless the computer says it is not.
  const mustBeAbsent =
    createSentAt !== null || (record === null && asked !== "click");
  if (mustBeAbsent && existence !== "absent") {
    return "Could not check whether this task was already made. Try again later.";
  }
  return createSentAt !== null && Date.now() - createSentAt < CREATE_SETTLE_MS
    ? "An earlier attempt may still be running. Try again in a few minutes."
    : null;
}

/** Why the request cannot be started, or what its create needs. */
function allowedStart(attempt: Attempt): Allowed | string {
  const { request, services, taskId, title } = attempt;
  if (title === "") return "The request has no title.";
  if (request.brief.trim() === "") return "The request has no brief.";
  const project = selectProject(useProjectsStore.getState(), request.projectId);
  if (project === null) return "The project no longer exists.";
  if (project.archived) return "The project is archived.";
  if (
    project.tasks.length >= PROJECT_TASKS_MAX_COUNT &&
    !project.tasks.some((task) => task.taskId === taskId)
  ) {
    return "The project has as many tasks as it can hold.";
  }
  const userId = useAuthStore.getState().profile?.userId ?? null;
  if (userId === null) return "Sign in to start a task.";
  const { client, computer } = services;
  if (client === null) return `${computer} cannot be reached.`;
  return { client, project, userId };
}

async function createAllowed(
  attempt: Attempt,
  allowed: Allowed,
  starting: StartProjectTaskServices,
): Promise<ProjectTaskStart> {
  const { requestId, request, services, taskId, chatId, title } = attempt;
  const { client, project, userId } = allowed;
  const { hostId } = request.mainChat;
  const { computer } = services;
  const folders = await taskStartFolders({
    client,
    project,
    hostId,
    computer,
    folderNames: request.folderNames,
    branch: request.branch,
    earlierBranchByPath: attempt.record?.branchByPath ?? {},
    requestId,
  });
  if (folders.kind === "failed") return fail(attempt, folders.reason);
  const run = await taskStartSettings({
    client,
    defaults: project.defaults,
    hostId,
    computer,
    mainChat: request.settings,
  });
  if (run.kind === "failed") return fail(attempt, run.reason);
  const first = await firstMessage(attempt, project, starting.supplyFiles);
  if (first.kind === "failed") return fail(attempt, first.reason);

  const message = {
    messageId: projectTaskMessageId(requestId),
    clientActionId: uuidv5(requestId, ID_NAMESPACES.clientAction),
    content: first.content,
    settings: run.settings,
  };
  const handoffScope = { hostId, userId, epicId: taskId };
  // Armed before the request leaves, as New Task does: whatever becomes of the
  // answer, the brief is re-sent under the same ids, which the host runs once,
  // until the host is seen to hold it.
  useInitialChatHandoffStore.getState().register({
    ...handoffScope,
    ...message,
    chatId,
    worktreeIntent: folders.worktreeIntent,
    placement: null,
    // The task's first chat: it opens as the task's bot.
    opensNewTask: true,
    createdAt: Date.now(),
  });
  // Stored before the request leaves, so that no later attempt misses it.
  const sending = {
    start: { status: "starting" },
    createSentAt: Date.now(),
    branchByPath: folders.branchByPath,
  } as const;
  if (!save(requestId, sending)) {
    useInitialChatHandoffStore.getState().consume(handoffScope);
    return storageFull();
  }
  const creation = await createTaskWithFirstMessage({
    client,
    queryClient: services.queryClient,
    createEpic: starting.createEpic,
    taskId,
    chatId,
    hostId,
    title,
    settings: run.settings,
    folders: folders.folders,
    worktreeIntent: folders.worktreeIntent,
    initialMessage: {
      ...message,
      sender: { type: "user", userId },
      accountContext: useAccountContextStore.getState().accountContext,
      sentFromHostId: readLocalHostIdSnapshot(),
    },
    // Two waits outlast the time the host gives itself to make worktrees.
    lostAnswerPolls: 2,
  });
  if (creation.kind === "created") {
    if (!creation.initialTurnStarted) return adopt(attempt, "unconfirmed");
    useInitialChatHandoffStore
      .getState()
      .markInitialTurnStarted(handoffScope, chatId);
    return adopt(attempt, "confirmed");
  }
  if (creation.kind === "failed") {
    useInitialChatHandoffStore.getState().consume(handoffScope);
  }
  // Counted from when the call gave up, not from the send: the transport may
  // have replayed the request long after that.
  return settleFailed(
    requestId,
    creation.reason,
    creation.kind === "unknown" ? Date.now() : null,
  );
}

type FirstMessage =
  | { readonly kind: "ready"; readonly content: SendableContent }
  | { readonly kind: "failed"; readonly reason: string };

/**
 * The brief under what Traycer tells a started task, with the project's context
 * attached as a file. A computer whose version takes no files gets the brief
 * without it, as New Task sends one.
 */
async function firstMessage(
  attempt: Attempt,
  project: Project,
  supplyFiles: StartProjectTaskServices["supplyFiles"],
): Promise<FirstMessage> {
  const { requestId, request, taskId, chatId } = attempt;
  const text = addedBlocksThenPlainText(
    [
      buildStartedTaskBlock({
        taskId: request.mainChat.taskId,
        agentId: request.mainChat.chatId,
      }),
      buildTaskInstructionsBlock(
        useSettingsStore.getState().suggestMarkingTasksDone,
      ),
    ],
    request.brief.trim(),
  );
  const built = buildProjectContextFile(project);
  const attached =
    built === null
      ? null
      : await withContextFile(
          text,
          built,
          uuidv5(requestId, ID_NAMESPACES.contextFile),
        );
  const supply = (
    content: JsonContent,
    readKept: ReadHeldFile,
  ): Promise<MessageFilesOutcome> =>
    supplyFiles({ content, epicId: taskId, chatId, readKept });
  const nothingKept: ReadHeldFile = () => Promise.resolve(undefined);
  let content = attached?.content ?? text;
  let outcome = await supply(content, attached?.readKept ?? nothingKept);
  if (outcome.kind === "outdated") {
    content = text;
    outcome = await supply(content, nothingKept);
  }
  if (outcome.kind === "ended") {
    return { kind: "failed", reason: "Sign in to start a task." };
  }
  if (outcome.kind !== "supplied") {
    return { kind: "failed", reason: messageFilesRefusalText(outcome) };
  }
  const sendable = sendableContent(content, outcome.files);
  return sendable === null
    ? { kind: "failed", reason: "Couldn't send the attached files." }
    : { kind: "ready", content: sendable };
}

/** `message` with the project's context file after it, and the file's bytes. */
async function withContextFile(
  message: JsonContent,
  file: ProjectContextFile,
  id: string,
): Promise<{
  readonly content: JsonContent;
  readonly readKept: ReadHeldFile;
}> {
  const bytes = new TextEncoder().encode(file.text);
  const hash = await sha256Hex(bytes);
  const attrs: ComposerFileAttachmentAttrs = {
    id,
    hash,
    fileName: file.fileName,
    mediaType: "text/markdown",
    size: bytes.byteLength,
    uploadState: null,
  };
  return {
    content: {
      ...message,
      content: [
        ...(message.content ?? []),
        {
          type: "paragraph",
          content: [{ type: FILE_ATTACHMENT_NODE_TYPE, attrs: { ...attrs } }],
        },
      ],
    },
    readKept: (asked) => Promise.resolve(asked === hash ? bytes : undefined),
  };
}

/** Takes the request's task, which exists, as started. */
function adopt(
  attempt: Attempt,
  firstMessageState: Started["firstMessage"],
): Promise<Started> {
  return completeStarted(attempt, {
    status: "started",
    accountId: useAuthStore.getState().profile?.userId ?? null,
    taskId: attempt.taskId,
    chatId: attempt.chatId,
    hostId: attempt.request.mainChat.hostId,
    branches: [],
    filed: false,
    labels: [],
    unknownLabels: [],
    failedLabels: [],
    firstMessage: firstMessageState,
  });
}

/**
 * What follows the create: the task's branches, its place in the project and
 * its labels. A failure here is reported on the started task.
 */
async function completeStarted(
  attempt: Attempt,
  started: Started,
): Promise<Started> {
  const { requestId, request, services, title } = attempt;
  const { taskId } = started;
  const branchByPath = readTaskStart(requestId)?.branchByPath ?? {};
  const branches =
    started.branches.length > 0
      ? started.branches
      : await taskBranches(services.client, taskId, branchByPath);
  const filed =
    started.filed || fileInProject(request.projectId, taskId, title);
  const labelling = await labelStartedTask({
    organization: services.organization,
    queryClient: services.queryClient,
    projectId: request.projectId,
    taskId,
    labelNames: request.labelNames,
  });
  // It may have been settled while this ran.
  const stored = readTaskStart(requestId)?.start;
  const done: Started = {
    ...started,
    firstMessage:
      stored?.status === "started" ? stored.firstMessage : started.firstMessage,
    branches,
    filed,
    labels: [...labelling.labels],
    unknownLabels: [...labelling.unknownLabels],
    failedLabels: [...labelling.failedLabels],
  };
  save(requestId, { start: done, createSentAt: null, branchByPath });
  return done;
}

/** A task the person has since filed elsewhere stays where they put it. */
function fileInProject(
  projectId: string,
  taskId: string,
  title: string,
): boolean {
  const elsewhere = useProjectsStore
    .getState()
    .projects.some(
      (project) =>
        project.id !== projectId &&
        project.tasks.some((task) => task.taskId === taskId),
    );
  return (
    elsewhere ||
    useProjectsStore
      .getState()
      .fileStartedTask({ projectId, taskId, title, now: Date.now() })
  );
}

/** As the host names them, else as they were asked for. */
async function taskBranches(
  client: HostClient<HostRpcRegistry> | null,
  taskId: string,
  asked: Readonly<Record<string, string>>,
): Promise<string[]> {
  const listed =
    client === null
      ? null
      : await client
          .request("worktree.listBindingsForEpic", { epicId: taskId })
          .catch(() => null);
  const named =
    listed?.rows.flatMap((row) =>
      row.mode === "worktree" && row.branch !== null ? [row.branch] : [],
    ) ?? [];
  return [...new Set(named.length > 0 ? named : Object.values(asked))];
}

function save(
  requestId: string,
  record: Omit<ProjectTaskStartRecord, "updatedAt">,
): boolean {
  return writeTaskStart(requestId, { ...record, updatedAt: Date.now() });
}

/** A failure before anything was sent: the record keeps what it knew. */
function fail(attempt: Attempt, reason: string): ProjectTaskStart {
  return settleFailed(
    attempt.requestId,
    reason,
    attempt.record?.createSentAt ?? null,
  );
}

function settleFailed(
  requestId: string,
  reason: string,
  createSentAt: number | null,
): ProjectTaskStart {
  const start: ProjectTaskStart = { status: "failed", reason };
  save(requestId, {
    start,
    createSentAt,
    branchByPath: readTaskStart(requestId)?.branchByPath ?? {},
  });
  return start;
}

/** Nothing was sent: without its record a request could start twice. */
function storageFull(): ProjectTaskStart {
  return {
    status: "failed",
    reason: "Traycer's storage on this device is full.",
  };
}

function lockName(requestId: string): string {
  return `traycer:project-task-start:${requestId}`;
}
