import { UNSAVED_EDITS_NOT_INCLUDED } from "@/components/projects/project-draft";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatByteSize } from "@/lib/format-byte-size";
import {
  buildProjectContextBlock,
  PROJECT_CONTEXT_LABEL,
} from "@/lib/projects/project-context-block";
import type { Project } from "@/lib/projects/project-model";

/** The project's context as a first message would carry it, with its size. */
export function ProjectContextPreviewDialog(props: {
  readonly project: Project;
  /** The page holds an edit the context does not have yet. */
  readonly unsavedEdits: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <ContextPreview
          project={props.project}
          unsavedEdits={props.unsavedEdits}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the open dialog only, so the block is built when it is read. */
function ContextPreview(props: {
  readonly project: Project;
  readonly unsavedEdits: boolean;
}) {
  const block = buildProjectContextBlock(props.project);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{PROJECT_CONTEXT_LABEL}</DialogTitle>
        <DialogDescription>
          {block === null
            ? "There is nothing to send. Add a description or instructions, or include a note."
            : `Sent with the first message, ${formatByteSize(new TextEncoder().encode(block).length)}.`}
          {props.unsavedEdits ? ` ${UNSAVED_EDITS_NOT_INCLUDED}` : null}
        </DialogDescription>
      </DialogHeader>
      {block === null ? null : (
        <pre className="max-h-[60vh] overflow-y-auto font-mono text-ui-xs whitespace-pre-wrap wrap-anywhere">
          {block}
        </pre>
      )}
    </>
  );
}
