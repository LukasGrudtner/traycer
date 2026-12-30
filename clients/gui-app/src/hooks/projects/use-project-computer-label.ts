import { useCallback } from "react";
import { useEffectiveHostId } from "@/hooks/host/use-effective-host-id";
import { useHostDirectoryList } from "@/hooks/host/use-host-directory-list-query";

/** What a project's surfaces call the computer with this host id. */
export function useProjectComputerLabel(): (hostId: string) => string {
  const currentHostId = useEffectiveHostId();
  const computers = useHostDirectoryList().data;
  return useCallback(
    (hostId: string) =>
      computers?.find((entry) => entry.hostId === hostId)?.label ??
      (hostId === currentHostId ? "This computer" : "Another computer"),
    [computers, currentHostId],
  );
}
