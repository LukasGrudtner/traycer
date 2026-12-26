import { useMemo } from "react";
import type { ProjectContextAttach } from "@/components/chat/composer/project-context-attach-context";
import { useIsMobileViewport } from "@/hooks/ui/use-mobile-viewport";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import type { Project } from "@/lib/projects/project-model";
import {
  readComposerDraftSnapshot,
  useComposerDraftStore,
} from "@/stores/composer/composer-draft-store";
import {
  selectActiveTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * The context block of the active project `epicId` is filed in, built from the
 * project as it is now; `null` with no such project or nothing to send. The one
 * rule for whether a message in a task carries project context.
 */
export function taskProjectContextBlock(epicId: string | null): string | null {
  if (epicId === null) return null;
  const project = selectActiveTaskProject(useProjectsStore.getState(), epicId);
  return project === null ? null : buildProjectContextBlock(project);
}

/**
 * The project context the chat's next message carries, or `null`: none was
 * asked for, it was asked for of another project than the task is filed in now,
 * or {@link taskProjectContextBlock} has none. Read as it is sent.
 */
export function chatProjectContextBlock(
  chatId: string,
  epicId: string | null,
): string | null {
  if (epicId === null) return null;
  const marked = readComposerDraftSnapshot(chatId).projectContextProjectId;
  const project = selectActiveTaskProject(useProjectsStore.getState(), epicId);
  return project !== null && project.id === marked
    ? taskProjectContextBlock(epicId)
    : null;
}

/**
 * The project whose context a message in the task can carry: the active project
 * `epicId` is filed in, when it has something to send.
 */
export function useTaskContextProject(epicId: string | null): Project | null {
  const project = useProjectsStore((state) =>
    epicId === null ? null : selectActiveTaskProject(state, epicId),
  );
  return useMemo(
    () =>
      project === null || buildProjectContextBlock(project) === null
        ? null
        : project,
    [project],
  );
}

/** The project whose context the chat's next message will carry, if any. */
export function useChatContextProject(
  chatId: string | null,
  epicId: string | null,
): Project | null {
  const project = useTaskContextProject(epicId);
  const marked = useComposerDraftStore((state) =>
    chatId === null
      ? null
      : (state.drafts[chatId]?.projectContextProjectId ?? null),
  );
  return project !== null && project.id === marked ? project : null;
}

/**
 * Adding the context of the project `epicId` is filed in to the chat's next
 * message. `null` for a task with no project context to send, and on a phone,
 * whose toolbar row has no room for another control.
 */
export function useProjectContextAttach(input: {
  readonly chatId: string;
  readonly epicId: string | null;
}): ProjectContextAttach | null {
  const { chatId, epicId } = input;
  const phone = useIsMobileViewport();
  const projectId = useTaskContextProject(epicId)?.id ?? null;
  const marked = useComposerDraftStore(
    (state) => state.drafts[chatId]?.projectContextProjectId ?? null,
  );
  return useMemo(() => {
    if (phone || projectId === null) return null;
    return {
      attach: () => {
        useComposerDraftStore
          .getState()
          .setProjectContextProject(chatId, projectId);
      },
      disabled: marked === projectId,
    };
  }, [chatId, marked, phone, projectId]);
}
