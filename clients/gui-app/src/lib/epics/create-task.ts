import type { QueryClient } from "@tanstack/react-query";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type {
  CreateEpicChatSeedV14,
  CreateEpicResponseV17,
} from "@traycer/protocol/host/epic/unary-schemas";
import type { WorktreeIntent } from "@traycer/protocol/host/worktree-schemas";
import { isTargetAnswer } from "@traycer/protocol/host-transport/remote/rpc-types";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import {
  HostRequestAbortedError,
  HostRpcError,
} from "@traycer-clients/shared/host-transport/host-messenger";
import { toastCreateOutcomeUnknown } from "@/hooks/epic/use-epic-create-mutation";
import { noteNewTaskBot } from "@/lib/bots-in-tasks/new-task-bot";
import type {
  SendableEpicCreate,
  SendableMessage,
} from "@/lib/composer/message-files";
import {
  buildEpicLight,
  buildRepoIdentifiers,
  buildWorkspaceAssociations,
} from "@/lib/epics/epic-create-request";
import {
  createOutcomeIsDecidable,
  pollEpicExistence,
} from "@/lib/epics/epic-existence-poll";
import { markInitialChatLanded } from "@/lib/epics/landed-initial-chats";
import {
  markEpicCreatedThisSession,
  unmarkEpicCreatedThisSession,
} from "@/lib/epics/session-created-epics";
import type { HostRpcRegistry } from "@/lib/host";
import { hostRunsOlderTraycer } from "@/lib/host/older-host";
import { seedEpicCreate } from "@/lib/worktree/seed-epic-create";
import { deriveWorkspaceMode } from "@/lib/worktree/workspace-mode";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import type { WorkspaceFolderInfo } from "@/stores/workspace/workspace-folders-store";

/** `epic.create` sent on one host's client, as its mutation exposes it. */
export type CreateEpicCommand = (
  request: SendableEpicCreate,
) => Promise<CreateEpicResponseV17>;

/** A first message as `epic.create` takes it, its files already supplied. */
export type TaskFirstMessage = NonNullable<
  CreateEpicChatSeedV14["initialMessage"]
> &
  SendableMessage;

interface CreateTaskInput {
  readonly client: HostClient<HostRpcRegistry>;
  readonly queryClient: QueryClient;
  readonly createEpic: CreateEpicCommand;
  readonly taskId: string;
  readonly chatId: string;
  readonly hostId: string;
  readonly title: string;
  readonly settings: ChatRunSettings;
  /** The folders on `hostId` the chat works in, primary first. */
  readonly folders: ReadonlyArray<WorkspaceFolderInfo>;
  /** `null` only with no folders. */
  readonly worktreeIntent: WorktreeIntent | null;
}

/** How a create outside the composer ended. */
type TaskCreation =
  /** `initialTurnStarted`: the host said the first message's turn had begun. */
  | { readonly kind: "created"; readonly initialTurnStarted: boolean }
  /** It was refused or failed: there is no task. */
  | { readonly kind: "failed"; readonly reason: string }
  /**
   * Whether the task was made could not be learned. `error`: what the create
   * ended with, where nobody has been told about it.
   */
  | {
      readonly kind: "unknown";
      readonly reason: string;
      readonly error: HostRpcError | null;
    };

/**
 * Creates a task holding one empty chat, outside the composer. Resolves `false`
 * when there is no task to use: the create was refused or failed, or its answer
 * was lost, which has been said, or the account changed meanwhile.
 */
export async function createTask(input: CreateTaskInput): Promise<boolean> {
  const created = await createTaskWithFirstMessage({
    ...input,
    initialMessage: null,
    lostAnswerPolls: 1,
  });
  // The create mutation leaves a chat's unanswered create to whoever sent it.
  if (created.kind === "unknown" && created.error !== null) {
    toastCreateOutcomeUnknown(created.error);
  }
  return created.kind === "created";
}

/** {@link createTask} with the chat's first message, saying how it ended. */
export async function createTaskWithFirstMessage(
  input: CreateTaskInput & {
    /** The host sends it and starts the chat's turn; `null` leaves it empty. */
    readonly initialMessage: TaskFirstMessage | null;
    /**
     * How many times in a row a task whose answer was lost is waited for, each
     * for the existence poll's budget.
     */
    readonly lostAnswerPolls: number;
  },
): Promise<TaskCreation> {
  const { taskId, chatId, hostId, folders, worktreeIntent } = input;
  const userId = useAuthStore.getState().profile?.userId ?? null;
  const sameAccount = (): boolean =>
    (useAuthStore.getState().profile?.userId ?? null) === userId;
  const now = Date.now();
  const workspaceFolders = folders.map((folder) => folder.path);
  const workspaceFolderInfoByPath = Object.fromEntries(
    folders.map((folder) => [folder.path, folder]),
  );
  useComposerRunSettingsStore
    .getState()
    .setEpicRunSettings(taskId, hostId, input.settings, now);
  // Before the request, as New Task does: the task list still lacks the task,
  // and its session has to open on the computer that created it.
  markEpicCreatedThisSession(taskId, hostId);
  const seed = seedEpicCreate({
    queryClient: input.queryClient,
    epicId: taskId,
    hostId,
    chat: {
      chatId,
      initialMessageId: input.initialMessage?.messageId ?? null,
      deferWorktreeProvisioning: false,
    },
    workspaceFolders,
    workspaceFolderInfoByPath,
  });
  const creation = await input
    .createEpic({
      epic: buildEpicLight({
        id: taskId,
        title: input.title,
        initialUserPrompt: "",
        now,
      }),
      repoIdentifiers: buildRepoIdentifiers(
        workspaceFolders,
        workspaceFolderInfoByPath,
      ),
      workspaces: buildWorkspaceAssociations(
        workspaceFolders,
        workspaceFolderInfoByPath,
      ),
      chat: {
        chatId,
        parentId: null,
        hostId,
        title: input.title,
        workspaceMode: deriveWorkspaceMode(
          workspaceFolders.length,
          worktreeIntent,
        ),
        worktreeIntent,
        initialMessage: input.initialMessage,
      },
      owner: null,
    })
    .then(
      (response): TaskCreation => {
        if (response.refusal !== undefined) {
          seed.discard();
          return { kind: "failed", reason: response.refusal.message };
        }
        seed.confirm();
        return {
          kind: "created",
          initialTurnStarted: response.initialTurnStarted === true,
        };
      },
      async (error: unknown): Promise<TaskCreation> => {
        seed.discard();
        if (!(error instanceof HostRpcError)) {
          return {
            kind: "unknown",
            reason: "The task could not be confirmed.",
            error: null,
          };
        }
        if (!mayHaveCreated(error)) {
          return { kind: "failed", reason: refusalReason(error) };
        }
        // A lost answer leaves a task that may well exist: ask for it by name.
        for (let poll = 0; poll < input.lostAnswerPolls; poll += 1) {
          const exists = await pollEpicExistence({
            client: input.client,
            hostId,
            epicId: taskId,
            isCurrent: sameAccount,
          }).then(
            (verdict) => verdict === "exists",
            () => false,
          );
          if (exists) {
            seed.recover();
            return { kind: "created", initialTurnStarted: false };
          }
        }
        return {
          kind: "unknown",
          reason: "No answer came back, and the task was not found.",
          // An aborted send has already had the mutation's notice.
          error: createOutcomeIsDecidable(error) ? error : null,
        };
      },
    );

  if (creation.kind !== "created" || !sameAccount()) {
    unmarkEpicCreatedThisSession(taskId);
    useComposerRunSettingsStore.getState().clearEpicRunSettings([taskId]);
    return creation.kind === "created"
      ? {
          kind: "unknown",
          reason: "The account changed during the create.",
          error: null,
        }
      : creation;
  }
  markEpicCreatedThisSession(taskId, hostId);
  markInitialChatLanded(hostId, taskId, chatId);
  if (!hostRunsOlderTraycer(hostId)) noteNewTaskBot(hostId, taskId, chatId);
  return creation;
}

/** Only the host's answer says why; the client's own error text stays unshown. */
function refusalReason(error: HostRpcError): string {
  return isTargetAnswer(error)
    ? error.message
    : "The task could not be created.";
}

/** An abort stops the wait for a create already sent, not the create. */
function mayHaveCreated(error: HostRpcError): boolean {
  return error instanceof HostRequestAbortedError
    ? error.mayHaveDispatched
    : createOutcomeIsDecidable(error);
}
