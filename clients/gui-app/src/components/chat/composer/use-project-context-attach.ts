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
  selectTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * The project context the chat's next message carries, or `null`: none was
 * asked for, or the task's project has nothing to send. Read as it is sent.
 */
export function chatProjectContextBlock(
  chatId: string,
  epicId: string | null,
): string | null {
  if (epicId === null) return null;
  if (!readComposerDraftSnapshot(chatId).includesProjectContext) return null;
  const project = selectTaskProject(useProjectsStore.getState(), epicId);
  return project === null ? null : buildProjectContextBlock(project);
}

/** The project `epicId` is filed in, when it has context to send. */
function useContextProject(epicId: string | null): Project | null {
  const project = useProjectsStore((state) =>
    epicId === null ? null : selectTaskProject(state, epicId),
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
  const project = useContextProject(epicId);
  const marked = useComposerDraftStore(
    (state) =>
      chatId !== null && state.drafts[chatId]?.includesProjectContext === true,
  );
  return marked ? project : null;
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
  const available = useContextProject(epicId) !== null;
  const marked = useComposerDraftStore(
    (state) => state.drafts[chatId]?.includesProjectContext === true,
  );
  return useMemo(() => {
    if (phone || !available) return null;
    return {
      attach: () => {
        useComposerDraftStore
          .getState()
          .setProjectContextIncluded(chatId, true);
      },
      disabled: marked,
    };
  }, [available, chatId, marked, phone]);
}
