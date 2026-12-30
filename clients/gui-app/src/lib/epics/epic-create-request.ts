import type {
  CreateEpicWorkspaceIdentifier,
  TaskRepoIdentifier,
} from "@traycer/protocol/host/epic/unary-schemas";
import { CURRENT_EPIC_VERSION } from "@traycer-clients/shared/epic/epic-version";
import { useAuthStore } from "@/stores/auth/auth-store";

/** The task record an `epic.create` sends for a new task. */
export function buildEpicLight(input: {
  readonly id: string;
  readonly title: string;
  readonly initialUserPrompt: string;
  readonly now: number;
}) {
  const profile = useAuthStore.getState().profile;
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
    createdBy: profile?.email ?? profile?.userName ?? "unknown",
    version: CURRENT_EPIC_VERSION,
  };
}

export function buildWorkspaceAssociations(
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

export function buildRepoIdentifiers(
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
