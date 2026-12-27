import type { QueryClient } from "@tanstack/react-query";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type {
  CreateEpicChatSeedV14,
  CreateEpicResponseV12,
  CreateEpicWorkspaceIdentifier,
  EpicCreateOwner,
  TaskRepoIdentifier,
} from "@traycer/protocol/host/epic/unary-schemas";
import type {
  WorktreeBindingSelectorRowV12,
  WorktreeIntent,
} from "@traycer/protocol/host/worktree-schemas";
import { isHostErrorAnswer } from "@traycer/protocol/host-transport/remote/rpc-types";
import { CURRENT_EPIC_VERSION } from "@traycer-clients/shared/epic/epic-version";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import {
  HostRequestAbortedError,
  HostRpcError,
  type RequestOfMethod,
} from "@traycer-clients/shared/host-transport/host-messenger";

import {
  createOutcomeIsDecidable,
  pollEpicExistence,
} from "@/lib/epics/epic-existence-poll";
import {
  markEpicCreatedThisSession,
  unmarkEpicCreatedThisSession,
} from "@/lib/epics/session-created-epics";
import type { HostRpcRegistry } from "@/lib/host";
import { hostQueryKeys } from "@/lib/query-keys";
import { deriveWorkspaceMode } from "@/lib/worktree/workspace-mode";
import {
  armEpicCreateSeedHoldTimer,
  clearEpicCreateSeedPending,
  clearUnheldEpicCreateSeed,
  markEpicCreateSeedPending,
} from "@/lib/worktree/pending-epic-create-seeds";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import type { WorkspaceFolderInfo } from "@/stores/workspace/workspace-folders-store";

/**
 * `epic.create` sent on one host's client, as its mutation exposes it. It
 * resolves with the LATEST line's response (`@1.2`): its `refusal` is the
 * `@1.2` instance, whose kind enum carries a member the released one does not,
 * so annotating the frozen type would stop describing the value returned.
 */
export type CreateEpicCommand = (
  request: RequestOfMethod<HostRpcRegistry, "epic.create">,
) => Promise<CreateEpicResponseV12>;

export interface SeededEpicCreate {
  readonly epicId: string;
  /** The validated placement host - never re-read off a client here. */
  readonly hostId: string;
  readonly title: string;
  readonly initialUserPrompt: string;
  readonly chat: CreateEpicChatSeedV14 | null;
  /** `epic.create@1.3`'s owner; `null` is the person. */
  readonly owner: EpicCreateOwner | null;
  readonly workspaceFolders: ReadonlyArray<string>;
  readonly workspaceFolderInfoByPath: Readonly<
    Record<string, WorkspaceFolderInfo>
  >;
  readonly now: number;
  /**
   * Handed the closure that re-establishes everything this create seeded,
   * for the ONE caller that can learn a rejected create actually landed.
   *
   * The teardown in `.catch` below is right for every rejection that means
   * what it says, and it runs before any caller sees the error - so a
   * caller that then polls and finds the epic has already lost the seed,
   * the pair entry and, with it, the release invalidation and the backstop
   * that would have landed the real binding row. It cannot rebuild them:
   * the optimistic rows, the seeded query key and the `release` closure are
   * all locals of this callback.
   *
   * Passed OUT rather than deferring the teardown, deliberately: a
   * recovery nobody invokes leaves today's behaviour exactly as it is,
   * while a deferred teardown nobody completes leaks a hold that suppresses
   * this epic's binding refetches until the window is reloaded.
   */
  readonly captureSeedRecovery: (recover: () => void) => void;
}

/**
 * One `epic.create` with its folder seed: the request, the optimistic folder
 * rows and their hold, and the rollback when nothing was created. Knows nothing
 * of the composer or its drafts, so every surface that creates a task builds it
 * the same way.
 */
export function createSeededEpic(
  input: SeededEpicCreate & {
    readonly queryClient: QueryClient;
    readonly createEpic: CreateEpicCommand;
  },
): Promise<CreateEpicResponseV12> {
  const { queryClient, createEpic } = input;
  const profile = useAuthStore.getState().profile;
  const hostId = input.hostId;
  const optimisticRows = buildOptimisticWorkspaceBindingRows(
    input.workspaceFolders,
    input.workspaceFolderInfoByPath,
    hostId,
  );
  // The seed is keyed by the composer's PLACEMENT host - the same host the
  // new epic's chat / terminal tabs bind to, so the tab-scoped readers
  // (e.g. chat-tile's availability query, which resolves via the tab host)
  // read this seed. Keep the create-time tab binding and the placement
  // host in lockstep, or seed under the host the initial tabs bind to
  // instead. (Before P1.2 this was the app-wide active host, which the
  // picker rebound; it is now the surface pin's resolved host.)
  const seededBindingsKey =
    optimisticRows.length > 0
      ? hostQueryKeys.method<HostRpcRegistry, "worktree.listBindingsForEpic">(
          hostId,
          "worktree.listBindingsForEpic",
          {
            epicId: input.epicId,
          },
        )
      : null;
  const seedBindings = () => {
    if (seededBindingsKey === null) return;
    queryClient.setQueryData<{
      readonly rows: WorktreeBindingSelectorRowV12[];
    }>(seededBindingsKey, { rows: [...optimisticRows] });
  };
  // Seed the binding-list query cache with the folders the user just picked
  // BEFORE the create resolves, so the in-epic chip and the command-palette
  // Files/Diff openers show them immediately instead of flashing empty
  // during the in-flight create.
  seedBindings();
  const seedChatId = input.chat?.chatId ?? null;
  // EVERY landing create registers an entry now, not only one that wrote
  // rows. Two independent facts ride it and they are not the same question:
  // `seedRows` is the `worktree.changed` burst guard's (does an optimistic
  // seed need protecting?), while `heldForDeferredCreate` is the
  // create-path refetch hold's (will the host have no binding row to answer
  // with until a post-response `git worktree add` lands?). A deferred
  // create whose picked folder produced no rows is the pair that needs
  // both answers to differ.
  //
  // While the create is in flight the seed is authoritative: a
  // `worktree.changed` burst refetch could return pre-binding
  // `{ rows: [] }` and clobber it, so the burst invalidation only MARKS
  // this epic's binding queries until the create settles - and, on the
  // deferred path, until the chat's own provisioning outcome.
  // Built once and used twice - at submit, and by the recovery below. The
  // two must be the SAME entry: a recovery that re-registered with, say,
  // `heldForDeferredCreate: false` would hand a deferred create's epic to
  // the first refetch that asked, which is the whole condition the hold
  // exists to prevent.
  const seedEntry = {
    hostId,
    seededMessageId: input.chat?.initialMessage?.messageId ?? null,
    seedRows: seededBindingsKey !== null,
    heldForDeferredCreate: input.chat?.deferWorktreeProvisioning === true,
    // The release IS an invalidate and nothing else: scoped to this epic's
    // own key (not the host-wide method scope the success path uses) and at
    // the default `refetchType: "active"`, so a mounted chip refetches now
    // and an unmounted one is marked - which is what lands the worktree row
    // on the next mount of a tile the user closed mid-window.
    release: () => {
      void queryClient.invalidateQueries({
        queryKey: hostQueryKeys.method<
          HostRpcRegistry,
          "worktree.listBindingsForEpic"
        >(hostId, "worktree.listBindingsForEpic", {
          epicId: input.epicId,
        }),
      });
    },
  };
  markEpicCreateSeedPending(input.epicId, seedChatId, seedEntry);
  input.captureSeedRecovery(() => {
    // The seeded rows first, so a chip that mounts between these two lines
    // reads folders rather than the empty listing the teardown left.
    seedBindings();
    markEpicCreateSeedPending(input.epicId, seedChatId, seedEntry);
    // ARMED HERE, and this is the part a plain re-registration would miss.
    // The backstop is normally armed by `useEpicCreateForClient.onSuccess`
    // - which never ran, because the response is exactly what was lost. An
    // entry with no timer and no response to release it would hold this
    // epic's binding listing until something unrelated refetched it, which
    // is a worse outcome than the teardown this is undoing.
    armEpicCreateSeedHoldTimer(input.epicId, seedChatId);
  });
  return createEpic({
    epic: buildEpicLight({
      id: input.epicId,
      title: input.title,
      initialUserPrompt: input.initialUserPrompt,
      createdBy: profile?.email ?? profile?.userName ?? "unknown",
      now: input.now,
    }),
    repoIdentifiers: buildRepoIdentifiers(
      input.workspaceFolders,
      input.workspaceFolderInfoByPath,
    ),
    workspaces: buildWorkspaceAssociations(
      input.workspaceFolders,
      input.workspaceFolderInfoByPath,
    ),
    chat: input.chat,
    // A team owner is floored at `epic.create@1.3` by the create
    // mutation, so it never reaches a host that would strip it.
    owner: input.owner,
  })
    .then((response) => {
      // A REFUSAL resolves, so it arrives HERE and not in the `.catch`
      // below - and the two arms want opposite things. Rolling back is
      // what a refusal needs: the seed exists to cover the in-flight
      // window for an epic that is about to exist, and after a refusal no
      // epic ever will, so re-asserting it would leave the chip and the
      // palette's Files/Diff openers listing folders for an epic id the
      // host never created. Same teardown as the rejection arm, minus the
      // rethrow: the call sites' own refusal branches settle the attempt,
      // and turning this into a rejection would route a refused create
      // into `onError`'s generic "Couldn't create epic." toast, discarding
      // the host's message and the repair the typed arm exists to offer.
      if (response.refusal !== undefined) {
        // UNCONDITIONAL, and it has to be: `onSuccess` returned at the
        // refusal before any hold or timer, and `onError` never touches the
        // marker, so nothing else would ever remove this entry.
        clearEpicCreateSeedPending(input.epicId, seedChatId);
        if (seededBindingsKey !== null) {
          queryClient.removeQueries({ queryKey: seededBindingsKey });
        }
        return response;
      }
      // Re-assert the seed after success to overwrite a racing first fetch
      // that returned `[]` before the host's warm-slot create seed landed
      // (no flicker). `useEpicCreateForClient`'s invalidation then
      // reconciles to the host's truth, including later removals, so the
      // chip can't get stuck showing removed folders.
      seedBindings();
      // UNHELD ONLY. A held entry has to survive its own response: the hold
      // was established at submit and `onSuccess` armed its timer before
      // this arm runs, so an unconditional delete here would leave nothing
      // that ever invalidates the epic's key - the chip would sit on the
      // seeded folders with no worktree row to follow. The tile driver (or
      // that timer) releases it.
      clearUnheldEpicCreateSeed(input.epicId, seedChatId);
      return response;
    })
    .catch((error: unknown) => {
      // Unconditional, like the refusal arm. A lifecycle throw inside
      // `onSuccess` AFTER the timer arm also rejects `mutateAsync` into
      // here, so this delete is what cancels that orphaned timer; for a
      // seeded entry the `removeQueries` below then makes the lost hold a
      // cold refetch of host truth rather than a stuck chip.
      clearEpicCreateSeedPending(input.epicId, seedChatId);
      // Roll back the seed so a failed create can't leave the chip showing
      // folders for an epic that never existed.
      if (seededBindingsKey !== null) {
        queryClient.removeQueries({ queryKey: seededBindingsKey });
      }
      throw error;
    });
}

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
  /** Whether the task was made could not be learned. */
  | { readonly kind: "unknown"; readonly reason: string };

/**
 * Creates a task holding one empty chat, outside the composer. Resolves `false`
 * when there is no task to use: the create was refused or failed, which the
 * create mutation has already said, or the account changed meanwhile.
 */
export async function createTask(input: CreateTaskInput): Promise<boolean> {
  const created = await createTaskWithFirstMessage({
    ...input,
    initialMessage: null,
    lostAnswerPolls: 1,
  });
  return created.kind === "created";
}

/** {@link createTask} with the chat's first message, saying how it ended. */
export async function createTaskWithFirstMessage(
  input: CreateTaskInput & {
    /** The host sends it and starts the chat's turn; `null` leaves it empty. */
    readonly initialMessage: CreateEpicChatSeedV14["initialMessage"];
    /**
     * How many times in a row a task whose answer was lost is waited for, each
     * for the existence poll's budget.
     */
    readonly lostAnswerPolls: number;
  },
): Promise<TaskCreation> {
  const { taskId, hostId, folders, worktreeIntent } = input;
  const userId = useAuthStore.getState().profile?.userId ?? null;
  const now = Date.now();
  const workspaceFolders = folders.map((folder) => folder.path);
  useComposerRunSettingsStore
    .getState()
    .setEpicRunSettings(taskId, hostId, input.settings, now);
  // Before the request, as New Task does: the task list still lacks the task,
  // and its session has to open on the computer that created it.
  markEpicCreatedThisSession(taskId, hostId);
  const seed: { recover: (() => void) | null } = { recover: null };
  const creation = await createSeededEpic({
    queryClient: input.queryClient,
    createEpic: input.createEpic,
    epicId: taskId,
    hostId,
    title: input.title,
    initialUserPrompt: "",
    workspaceFolders,
    workspaceFolderInfoByPath: Object.fromEntries(
      folders.map((folder) => [folder.path, folder]),
    ),
    now,
    owner: null,
    captureSeedRecovery: (recover) => {
      seed.recover = recover;
    },
    chat: {
      chatId: input.chatId,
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
  }).then(
    (response): TaskCreation =>
      response.refusal === undefined
        ? {
            kind: "created",
            initialTurnStarted: response.initialTurnStarted === true,
          }
        : { kind: "failed", reason: response.refusal.message },
    async (error: unknown): Promise<TaskCreation> => {
      if (!(error instanceof HostRpcError)) {
        return { kind: "unknown", reason: "The task could not be confirmed." };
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
        }).then(
          (verdict) => verdict === "exists",
          () => false,
        );
        if (exists) {
          seed.recover?.();
          return { kind: "created", initialTurnStarted: false };
        }
      }
      return {
        kind: "unknown",
        reason: "No answer came back, and the task was not found.",
      };
    },
  );
  const sameAccount =
    (useAuthStore.getState().profile?.userId ?? null) === userId;
  if (creation.kind !== "created" || !sameAccount) {
    unmarkEpicCreatedThisSession(taskId);
    useComposerRunSettingsStore.getState().clearEpicRunSettings([taskId]);
    return creation.kind === "created"
      ? { kind: "unknown", reason: "The account changed during the create." }
      : creation;
  }
  markEpicCreatedThisSession(taskId, hostId);
  return creation;
}

/** Only the host's answer says why; the client's own error text stays unshown. */
function refusalReason(error: HostRpcError): string {
  return isHostErrorAnswer(error)
    ? error.message
    : "The task could not be created.";
}

/** An abort stops the wait for a create already sent, not the create. */
function mayHaveCreated(error: HostRpcError): boolean {
  return error instanceof HostRequestAbortedError
    ? error.mayHaveDispatched
    : createOutcomeIsDecidable(error);
}

function buildEpicLight(input: {
  readonly id: string;
  readonly title: string;
  readonly initialUserPrompt: string;
  readonly createdBy: string;
  readonly now: number;
}) {
  return {
    id: input.id,
    title: input.title,
    initialUserPrompt: input.initialUserPrompt,
    ticketCount: 0,
    specCount: 0,
    storyCount: 0,
    reviewCount: 0,
    status: "todo",
    createdAt: input.now,
    updatedAt: input.now,
    createdBy: input.createdBy,
    version: CURRENT_EPIC_VERSION,
  };
}

function buildWorkspaceAssociations(
  workspaceFolders: ReadonlyArray<string>,
  workspaceFolderInfoByPath: Readonly<
    Record<string, { readonly repoIdentifier: TaskRepoIdentifier | null }>
  >,
): CreateEpicWorkspaceIdentifier[] {
  return workspaceFolders.flatMap((workspacePath) =>
    Object.hasOwn(workspaceFolderInfoByPath, workspacePath)
      ? [{ workspacePath }]
      : [],
  );
}

// Minimal binding rows from the picked folders for the optimistic chip. Git
// details are unknown here and are filled in by the host's
// `worktree.listBindingsForEpic` response, which supersedes this seed.
function buildOptimisticWorkspaceBindingRows(
  workspaceFolders: ReadonlyArray<string>,
  workspaceFolderInfoByPath: Readonly<
    Record<string, { readonly repoIdentifier: TaskRepoIdentifier | null }>
  >,
  hostId: string | null,
): WorktreeBindingSelectorRowV12[] {
  if (hostId === null) return [];
  let addedRowCount = 0;
  return workspaceFolders.flatMap((workspacePath) => {
    if (!Object.hasOwn(workspaceFolderInfoByPath, workspacePath)) {
      return [];
    }
    const repoIdentifier =
      workspaceFolderInfoByPath[workspacePath].repoIdentifier;
    const isPrimary = addedRowCount === 0;
    addedRowCount += 1;
    return [
      {
        hostId,
        runningDir: workspacePath,
        workspacePath,
        worktreePath: null,
        mode: "local",
        isGitRepo: repoIdentifier !== null,
        repoIdentifier,
        branch: null,
        isPrimary,
        isImported: false,
        setupState: "not_required",
        disabledReason: null,
        sources: [],
        // The seed's git facts are a client-side guess (cloud association ≠
        // a git probe). A folder we could not associate to a repo is
        // git-unverified, so it renders as "checking" until the host's real
        // listing supersedes this seed; an associated (git) folder is shown
        // as-is.
        isGitResolvePending: repoIdentifier === null,
      },
    ];
  });
}

function buildRepoIdentifiers(
  workspaceFolders: ReadonlyArray<string>,
  workspaceFolderInfoByPath: Readonly<
    Record<string, { readonly repoIdentifier: TaskRepoIdentifier | null }>
  >,
): TaskRepoIdentifier[] {
  return Array.from(
    new Map(
      workspaceFolders.flatMap((folderPath) => {
        if (!Object.hasOwn(workspaceFolderInfoByPath, folderPath)) return [];
        const repoIdentifier =
          workspaceFolderInfoByPath[folderPath].repoIdentifier;
        return repoIdentifier === null
          ? []
          : [
              [
                `${repoIdentifier.owner}/${repoIdentifier.repo}`,
                repoIdentifier,
              ] as const,
            ];
      }),
    ).values(),
  );
}
