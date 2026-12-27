import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AddedBlock } from "@/lib/composer/added-blocks";

/** A block Traycer added to a sent message, folded to one row until opened. */
export function ChatMessageAddedBlock(props: { readonly block: AddedBlock }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={`message-${props.block.kind}`} className="mb-2 min-w-0">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="max-w-full min-w-0"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
        <span className="truncate">{props.block.label}</span>
      </Button>
      {open ? (
        <pre className="max-h-[40vh] overflow-y-auto font-mono text-ui-xs whitespace-pre-wrap wrap-anywhere text-muted-foreground">
          {props.block.text}
        </pre>
      ) : null}
    </div>
  );
}
