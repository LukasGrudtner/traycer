import type { QueryClient } from "@tanstack/react-query";
import type { WorktreeBindingSelectorRowV12 } from "@traycer/protocol/host/worktree-schemas";
import type { HostRpcRegistry } from "@/lib/host";
import { hostQueryKeys } from "@/lib/query-keys";
import { buildOptimisticWorkspaceBindingRows } from "@/lib/worktree/optimistic-binding-rows";
import {
  armEpicCreateSeedHoldTimer,
  clearEpicCreateSeedPending,
  clearUnheldEpicCreateSeed,
  markEpicCreateSeedPending,
} from "@/lib/worktree/pending-epic-create-seeds";
import type { WorkspaceFolderInfo } from "@/stores/workspace/workspace-folders-store";

/** The folder rows one `epic.create` seeds, and what becomes of them. */
export interface EpicCreateSeed {
  /**
   * Re-establishes everything the create seeded, for the ONE caller that can
   * learn a rejected create actually landed.
   *
   * {@link EpicCreateSeed.discard} is right for every rejection that means what
   * it says, and it runs before that caller sees the error - so a caller that
   * then polls and finds the epic has already lost the seed, the pair entry
   * and, with it, the release invalidation and the backstop that would have
   * landed the real binding row.
   *
   * Offered rather than deferring the teardown, deliberately: a recovery nobody
   * invokes leaves the teardown exactly as it is, while a deferred teardown
   * nobody completes leaks a hold that suppresses this epic's binding refetches
   * until the window is reloaded.
   */
  readonly recover: () => void;
  /** The host made the epic. */
  readonly confirm: () => void;
  /** No epic was made: the create was refused or failed. */
  readonly discard: () => void;
}

/**
 * Seeds the binding-list query cache with the folders the person picked BEFORE
 * the create resolves, so the in-epic chip and the command-palette Files/Diff
 * openers show them immediately instead of flashing empty during the in-flight
 * create.
 */
export function seedEpicCreate(input: {
  readonly queryClient: QueryClient;
  readonly epicId: string;
  /** The host the create goes to, which the initial tabs bind to. */
  readonly hostId: string;
  readonly chat: {
    readonly chatId: string;
    readonly initialMessageId: string | null;
    readonly deferWorktreeProvisioning: boolean;
  } | null;
  readonly workspaceFolders: ReadonlyArray<string>;
  readonly workspaceFolderInfoByPath: Readonly<
    Record<string, WorkspaceFolderInfo>
  >;
}): EpicCreateSeed {
  const { queryClient, epicId, hostId } = input;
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
  // instead. (Before the redesign this was the app-wide active host, which the
  // picker rebound; it is now the surface pin's resolved host.)
  const seededBindingsKey =
    optimisticRows.length > 0
      ? hostQueryKeys.method<HostRpcRegistry, "worktree.listBindingsForEpic">(
          hostId,
          "worktree.listBindingsForEpic",
          { epicId },
        )
      : null;
  const seedBindings = () => {
    if (seededBindingsKey === null) return;
    queryClient.setQueryData<{
      readonly rows: WorktreeBindingSelectorRowV12[];
    }>(seededBindingsKey, { rows: [...optimisticRows] });
  };
  seedBindings();
  const seedChatId = input.chat?.chatId ?? null;
  // EVERY create registers an entry now, not only one that wrote rows. Two
  // independent facts ride it and they are not the same question: `seedRows`
  // is the `worktree.changed` burst guard's (does an optimistic seed need
  // protecting?), while `heldForDeferredCreate` is the create-path refetch
  // hold's (will the host have no binding row to answer with until a
  // post-response `git worktree add` lands?). A deferred create whose picked
  // folder produced no rows is the pair that needs both answers to differ.
  //
  // While the create is in flight the seed is authoritative: a
  // `worktree.changed` burst refetch could return pre-binding `{ rows: [] }`
  // and clobber it, so the burst invalidation only MARKS this epic's binding
  // queries until the create settles - and, on the deferred path, until the
  // chat's own provisioning outcome.
  //
  // Built once and used twice - here, and by the recovery below. The two must
  // be the SAME entry: a recovery that re-registered with, say,
  // `heldForDeferredCreate: false` would hand a deferred create's epic to the
  // first refetch that asked, which is the whole condition the hold exists to
  // prevent.
  const seedEntry = {
    hostId,
    seededMessageId: input.chat?.initialMessageId ?? null,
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
        >(hostId, "worktree.listBindingsForEpic", { epicId }),
      });
    },
  };
  markEpicCreateSeedPending(epicId, seedChatId, seedEntry);
  return {
    recover: () => {
      // The seeded rows first, so a chip that mounts between these two lines
      // reads folders rather than the empty listing the teardown left.
      seedBindings();
      markEpicCreateSeedPending(epicId, seedChatId, seedEntry);
      // ARMED HERE, and this is the part a plain re-registration would miss.
      // The backstop is normally armed by `useEpicCreateForClient.onSuccess`
      // - which never ran, because the response is exactly what was lost. An
      // entry with no timer and no response to release it would hold this
      // epic's binding listing until something unrelated refetched it, which
      // is a worse outcome than the teardown this is undoing.
      armEpicCreateSeedHoldTimer(epicId, seedChatId);
    },
    confirm: () => {
      // Re-assert the seed after success to overwrite a racing first fetch
      // that returned `[]` before the host's warm-slot create seed landed
      // (no flicker). `useEpicCreateForClient`'s invalidation then reconciles
      // to the host's truth, including later removals, so the chip can't get
      // stuck showing removed folders.
      seedBindings();
      // UNHELD ONLY. A held entry has to survive its own response: the hold
      // was established at submit and `onSuccess` armed its timer before this
      // runs, so an unconditional delete here would leave nothing that ever
      // invalidates the epic's key - the chip would sit on the seeded folders
      // with no worktree row to follow. The tile driver (or that timer)
      // releases it.
      clearUnheldEpicCreateSeed(epicId, seedChatId);
    },
    discard: () => {
      // UNCONDITIONAL, and it has to be: `onSuccess` returns at a refusal
      // before any hold or timer, and `onError` never touches the marker, so
      // nothing else would ever remove this entry. A lifecycle throw inside
      // `onSuccess` AFTER the timer arm also rejects `mutateAsync`, so this
      // delete is what cancels that orphaned timer; for a seeded entry the
      // `removeQueries` below then makes the lost hold a cold refetch of host
      // truth rather than a stuck chip.
      clearEpicCreateSeedPending(epicId, seedChatId);
      // Roll back the seed so a create that made nothing can't leave the chip
      // showing folders for an epic that never existed.
      if (seededBindingsKey !== null) {
        queryClient.removeQueries({ queryKey: seededBindingsKey });
      }
    },
  };
}
