import { useMaybeChatTranscript } from "@/components/chat/chat-transcript-context";
import type { Project } from "@/lib/projects/project-model";
import {
  selectMainChatProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/** The project whose main chat this transcript is, or `null`. */
export function useMainChatProject(): Project | null {
  const transcript = useMaybeChatTranscript();
  return useProjectsStore((state) =>
    transcript === null
      ? null
      : selectMainChatProject(state, transcript.chatId, transcript.hostId),
  );
}
