import { useCallback } from "react";
import type { JsonContent } from "@traycer/protocol/common/registry";
import type { OrganizationView } from "@traycer/protocol/host/organization/contracts";
import { useOrganization } from "@/hooks/organization/organization-context";
import { isCloseLabel } from "@/hooks/organization/use-task-lifecycle";
import {
  carriesMainChatRole,
  withMainChatRoleBlock,
} from "@/lib/composer/added-blocks";
import { buildMainChatRoleBlock } from "@/lib/projects/main-chat-role";
import {
  mainChatRoleIsInPlace,
  type ChatRoleState,
} from "@/lib/projects/main-chat-role-delivery";
import { useProjectsStore } from "@/stores/projects/projects-store";

/**
 * The person's own labels, but for the one only they may put on a task; `null`
 * while they are not loaded.
 */
function labelNamesFor(
  view: OrganizationView | undefined,
  userId: string | null,
): ReadonlyArray<string> | null {
  if (view?.ready !== true) return null;
  return view.catalog
    .filter(
      (label) =>
        label.kind === "custom" &&
        label.ownerId === userId &&
        !isCloseLabel(label, userId),
    )
    .map((label) => label.name);
}

/**
 * What a chat sends for a message the person wrote. A project's main chat adds
 * its role, built from the project as it is now, when its agent no longer has
 * it; every other chat sends the message as it is.
 */
export function useMainChatSendContent(
  epicId: string,
  chatId: string,
): (
  content: JsonContent,
  state: ChatRoleState,
) => { readonly content: JsonContent; readonly isMainChat: boolean } {
  const organization = useOrganization();
  const readView = organization?.readView;
  const userId = organization?.userId ?? null;
  return useCallback(
    (content: JsonContent, state: ChatRoleState) => {
      const project = useProjectsStore
        .getState()
        .projects.find(
          (entry) =>
            entry.mainChat?.taskId === epicId &&
            entry.mainChat.chatId === chatId,
        );
      if (project === undefined) return { content, isMainChat: false };
      if (carriesMainChatRole(content) || mainChatRoleIsInPlace(state)) {
        return { content, isMainChat: true };
      }
      const role = buildMainChatRoleBlock({
        project,
        agentId: chatId,
        labelNames: labelNamesFor(readView?.(), userId),
        folderNames: [...new Set(project.folders.map((folder) => folder.name))],
      });
      return {
        content: withMainChatRoleBlock(content, role),
        isMainChat: true,
      };
    },
    [epicId, chatId, readView, userId],
  );
}
