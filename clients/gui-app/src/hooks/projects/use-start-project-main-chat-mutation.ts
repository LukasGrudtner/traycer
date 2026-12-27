import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from "@tanstack/react-query";
import { v4 as uuidv4 } from "uuid";
import { toast } from "sonner";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { useEpicCreateForClient } from "@/hooks/epic/use-epic-create-mutation";
import { useOpenProjectMainChat } from "@/hooks/projects/use-open-project-main-chat";
import { createTask } from "@/lib/epics/create-task";
import type { HostRpcRegistry } from "@/lib/host";
import {
  PROJECT_TASKS_MAX_COUNT,
  type ProjectMainChat,
} from "@/lib/projects/project-model";
import { projectMutationKeys } from "@/lib/query-keys";
import {
  useProjectSurfaceStore,
  type ProjectPageTab,
} from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

const MAIN_CHAT_TITLE = "Main chat";

function shownTabOf(projectId: string): ProjectPageTab | null {
  const page = useProjectSurfaceStore.getState().page;
  return page?.projectId === projectId ? page.tab : null;
}

export interface ProjectMainChatStart {
  readonly hostId: string;
  readonly settings: ChatRunSettings;
}

/**
 * Creates a task for a project's main chat on one computer, working in the
 * project's folders there without a worktree, and makes it the project's main
 * chat. A failed create leaves the project as it was.
 */
export function useStartProjectMainChatMutation(input: {
  readonly projectId: string;
  /** The picked computer's client. */
  readonly client: HostClient<HostRpcRegistry> | null;
}): UseMutationResult<void, Error, ProjectMainChatStart> {
  const { projectId, client } = input;
  const queryClient = useQueryClient();
  const createEpic = useEpicCreateForClient(client);
  const openMainChat = useOpenProjectMainChat();
  return useMutation({
    mutationKey: projectMutationKeys.startMainChat(projectId),
    // The create reaches a computer directly, and says so when it cannot.
    networkMode: "always",
    mutationFn: async ({ hostId, settings }: ProjectMainChatStart) => {
      const project = selectProject(useProjectsStore.getState(), projectId);
      if (project === null || client === null) return;
      // Before the create, so a retry leaves no further task outside it.
      if (project.tasks.length >= PROJECT_TASKS_MAX_COUNT) {
        toast.error("This project is full. Remove a task from it first.");
        return;
      }
      const replaced = project.mainChat;
      const startedOn = shownTabOf(projectId);
      const folders = project.folders
        .filter((folder) => folder.hostId === hostId)
        .map((folder) => ({
          path: folder.workspacePath,
          name: folder.name,
          repoIdentifier: folder.repo,
          hostId,
        }));
      const taskId = uuidv4();
      const chatId = uuidv4();
      const created = await createTask({
        client,
        queryClient,
        createEpic: createEpic.mutateAsync,
        taskId,
        chatId,
        hostId,
        title: MAIN_CHAT_TITLE,
        settings,
        folders,
        worktreeIntent:
          folders.length === 0
            ? null
            : {
                entries: folders.map((folder, index) => ({
                  kind: "local",
                  workspacePath: folder.path,
                  repoIdentifier: folder.repoIdentifier,
                  isPrimary: index === 0,
                })),
              },
      });
      if (!created) return;
      const mainChat: ProjectMainChat = {
        taskId,
        chatId,
        hostId,
        startedAt: Date.now(),
      };
      // Read before the project changes: someone who has left the page they
      // pressed Start on is not pulled into the chat.
      const stillShown =
        startedOn !== null && shownTabOf(projectId) === startedOn;
      // Another window may have started one while this was being created.
      const current =
        selectProject(useProjectsStore.getState(), projectId)?.mainChat ?? null;
      if (current !== null && current.taskId !== replaced?.taskId) {
        toast.error("This project already has a new main chat.", {
          description: `The one you just started is in your tasks as "${MAIN_CHAT_TITLE}".`,
        });
        return;
      }
      const taken = useProjectsStore.getState().setProjectMainChat({
        projectId,
        mainChat,
        title: MAIN_CHAT_TITLE,
        now: mainChat.startedAt,
      });
      if (!taken) {
        toast.error("This project couldn't take the main chat.", {
          description: `It is in your tasks as "${MAIN_CHAT_TITLE}".`,
        });
        return;
      }
      if (stillShown) openMainChat(mainChat);
    },
  });
}
