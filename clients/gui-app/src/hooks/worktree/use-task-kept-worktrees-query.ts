import { useEffect, useMemo } from "react";
import { queryOptions, useQueries } from "@tanstack/react-query";
import {
  WORKTREE_HOST_LISTING_PARAMS,
  WORKTREE_HOST_LISTING_UNWATCHED_STALE_MS,
} from "@/hooks/worktree/use-worktree-host-listing";
import { useConnectableHostIds } from "@/hooks/host/use-connectable-host-ids";
import { useHostDirectoryList } from "@/hooks/host/use-host-directory-list-query";
import { useHostBinding, type HostRpcRegistry } from "@/lib/host";
import { resolveNamedHostClient } from "@/lib/host/binding-host-client";
import type { HostRuntimeBinding } from "@/providers/host-runtime-provider";
import { withHostQueryErrorBoundary } from "@/lib/query/host-query-error-boundary";
import { hostQueryKeys } from "@/lib/query-keys";
import { otherOwnerTaskIds } from "@/lib/worktree/done-worktree-verdict";
import {
  setDoneWorktreeKept,
  useDoneWorktreeStore,
} from "@/stores/worktree/done-worktree-store";

const NO_HOSTS: readonly string[] = [];

export interface TaskKeptWorktrees {
  /** A worktree of the task's is still there, as far as is known. */
  readonly kept: boolean;
  /** Some of it is the task's alone, or cannot be checked from here. */
  readonly deletable: boolean;
  /** The other tasks that use one of them. */
  readonly sharedWithTaskIds: readonly string[];
}

/** The shared base listing of one computer, the one other surfaces read. */
function hostListingQueryOptions(
  binding: HostRuntimeBinding<HostRpcRegistry> | null,
  hostId: string,
) {
  const queryFn = () =>
    withHostQueryErrorBoundary("worktree.listAllForHost", () => {
      const client = resolveNamedHostClient(binding, hostId);
      if (client === null) throw new Error("No client for this computer.");
      return client.request(
        "worktree.listAllForHost",
        WORKTREE_HOST_LISTING_PARAMS,
      );
    });
  return queryOptions({
    queryKey: hostQueryKeys.method<HostRpcRegistry, "worktree.listAllForHost">(
      hostId,
      "worktree.listAllForHost",
      WORKTREE_HOST_LISTING_PARAMS,
    ),
    queryFn,
    staleTime: WORKTREE_HOST_LISTING_UNWATCHED_STALE_MS,
    retry: false,
  });
}

/**
 * The worktrees a task still has on the computers that can be reached, plus
 * the ones remembered on a computer of the account that cannot be asked.
 */
export function useTaskKeptWorktrees(taskId: string): TaskKeptWorktrees {
  const binding = useHostBinding();
  const { hostIds } = useConnectableHostIds();
  const directory = useHostDirectoryList().data;
  const remembered = useDoneWorktreeStore(
    (state) => state.keptHostIdsByTaskId[taskId] ?? NO_HOSTS,
  );
  const listings = useQueries({
    queries: hostIds.map((hostId) => hostListingQueryOptions(binding, hostId)),
  });
  const answered = listings.flatMap((listing, index) =>
    listing.isSuccess
      ? [
          {
            hostId: hostIds[index],
            worktrees: listing.data.worktrees,
            // Read since this row appeared, not left over from before.
            current: listing.isFetchedAfterMount && !listing.isStale,
          },
        ]
      : [],
  );
  const emptiedKey = answered
    .filter(
      (listing) =>
        listing.current &&
        remembered.includes(listing.hostId) &&
        listing.worktrees.every((entry) =>
          entry.owners.every((owner) => owner.epicId !== taskId),
        ),
    )
    .map((listing) => listing.hostId)
    .join(",");
  // A computer that answers with no worktree of the task's is no longer
  // remembered to hold one, or it would be said to once it cannot be reached.
  useEffect(() => {
    if (emptiedKey.length === 0) return;
    for (const hostId of emptiedKey.split(",")) {
      setDoneWorktreeKept(taskId, hostId, false);
    }
  }, [emptiedKey, taskId]);
  const owned = answered.flatMap(({ worktrees }) =>
    worktrees.filter((entry) =>
      entry.owners.some((owner) => owner.epicId === taskId),
    ),
  );
  const unasked = remembered.some(
    (hostId) =>
      // A computer that has left the account holds nothing to wait for.
      (directory === undefined ||
        directory.some((entry) => entry.hostId === hostId)) &&
      answered.every((listing) => listing.hostId !== hostId),
  );
  const sharedIds = [
    ...new Set(owned.flatMap((entry) => otherOwnerTaskIds(entry, taskId))),
  ];
  const sharedKey = sharedIds.join(",");
  const sharedWithTaskIds = useMemo(
    () => (sharedKey.length === 0 ? [] : sharedKey.split(",")),
    [sharedKey],
  );
  return {
    kept: owned.length > 0 || unasked,
    deletable:
      unasked ||
      owned.some((entry) => otherOwnerTaskIds(entry, taskId).length === 0),
    sharedWithTaskIds,
  };
}
