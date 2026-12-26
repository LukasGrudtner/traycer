import { MessageSquare } from "lucide-react";
import type { ReactNode } from "react";

export function MainChatGlyph(): ReactNode {
  return <MessageSquare aria-hidden className="size-3.5 shrink-0" />;
}

/** What a project's main chat is listed as, wherever its row is. */
export function MainChatLabel(): ReactNode {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <MainChatGlyph />
      <span className="truncate">Main chat</span>
    </span>
  );
}
