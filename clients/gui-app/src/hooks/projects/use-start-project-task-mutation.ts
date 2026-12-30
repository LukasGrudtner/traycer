import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from "@tanstack/react-query";
import { useSupplyMessageFiles } from "@/hooks/composer/use-supply-message-files";
import { useEpicCreateForClient } from "@/hooks/epic/use-epic-create-mutation";
import { useHostClientForHostId } from "@/hooks/host/use-host-client-for-host-id";
import { useOrganization } from "@/hooks/organization/organization-context";
import { useProjectComputerLabel } from "@/hooks/projects/use-project-computer-label";
import { useWritePress } from "@/hooks/use-write-press";
import {
  dismissProjectTaskStart,
  startProjectTask,
  type ProjectTaskRequest,
  type StartProjectTaskRequest,
} from "@/lib/projects/start-project-task";
import { projectMutationKeys } from "@/lib/query-keys";
import type { ProjectTaskStart } from "@/stores/projects/project-task-starts-store";

/** What one block of the main chat's reply asks for. */
export type ProjectTaskAsk = Omit<
  StartProjectTaskRequest,
  "projectId" | "mainChat"
>;

/** {@link ProjectTaskAsk} without why it is asked. */
type ProjectTaskDetails = Omit<ProjectTaskRequest, "projectId" | "mainChat">;

/** A project and the chat whose replies ask for its tasks. */
type ProjectMainChat = Pick<StartProjectTaskRequest, "projectId" | "mainChat">;

/**
 * Starts tasks a project's main chat asks for, resolving with where each
 * request stands, or `null` for a `look` at one with no record. It opens and
 * focuses nothing.
 */
export function useStartProjectTaskMutation(
  input: ProjectMainChat,
): UseMutationResult<ProjectTaskStart | null, Error, ProjectTaskAsk> {
  const { projectId, mainChat } = input;
  const services = useProjectTaskServices(mainChat.hostId);
  const client = services.client;
  const createEpic = useEpicCreateForClient(client);
  const supply = useSupplyMessageFiles();
  const takeWritePress = useWritePress();
  return useMutation({
    mutationKey: projectMutationKeys.startTask(projectId),
    // The create reaches a computer directly, and says so when it cannot.
    networkMode: "always",
    mutationFn: (ask: ProjectTaskAsk) => {
      // Taken as the start is asked for: it goes out on that sign-in or not.
      const press = takeWritePress();
      return startProjectTask(
        { ...ask, projectId, mainChat },
        {
          ...services,
          createEpic: createEpic.mutateAsync,
          supplyFiles: ({ content, epicId, chatId, readKept }) =>
            supply({
              content,
              target:
                client === null
                  ? null
                  : { hostId: mainChat.hostId, client, epicId, chatId },
              press,
              signal: null,
              readKept,
            }),
        },
      );
    },
  });
}

/**
 * Sets a request aside for good. It resolves `started` instead when the request
 * turns out to have made its task.
 */
export function useDismissProjectTaskStartMutation(
  input: ProjectMainChat,
): UseMutationResult<ProjectTaskStart, Error, ProjectTaskDetails> {
  const { projectId, mainChat } = input;
  const services = useProjectTaskServices(mainChat.hostId);
  return useMutation({
    mutationKey: projectMutationKeys.dismissTaskStart(projectId),
    // It is stored on this device whether or not the computer answers.
    networkMode: "always",
    mutationFn: (ask: ProjectTaskDetails) =>
      dismissProjectTaskStart({ ...ask, projectId, mainChat }, services),
  });
}

function useProjectTaskServices(hostId: string) {
  const queryClient = useQueryClient();
  const client = useHostClientForHostId(hostId);
  const organization = useOrganization();
  const computerLabel = useProjectComputerLabel();
  return {
    client,
    queryClient,
    organization,
    computer: computerLabel(hostId),
  };
}
