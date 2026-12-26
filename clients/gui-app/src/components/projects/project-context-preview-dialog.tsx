import { UNSAVED_EDITS_NOT_INCLUDED } from "@/components/projects/project-draft";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatByteSize } from "@/lib/format-byte-size";
import { buildProjectContextFile } from "@/lib/projects/project-context-file";
import type { Project } from "@/lib/projects/project-model";

/** The project's context file as it would be attached, with its size. */
export function ProjectContextPreviewDialog(props: {
  readonly project: Project;
  /** The page holds an edit the file does not have yet. */
  readonly unsavedEdits: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <ContextFilePreview
          project={props.project}
          unsavedEdits={props.unsavedEdits}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the open dialog only, so the file is built when it is read. */
function ContextFilePreview(props: {
  readonly project: Project;
  readonly unsavedEdits: boolean;
}) {
  const file = buildProjectContextFile(props.project);
  return (
    <>
      <DialogHeader>
        <DialogTitle>Preview file</DialogTitle>
        <DialogDescription>
          {file === null
            ? "There is nothing to attach. Add a description or instructions, or include a note."
            : `${file.fileName}, ${formatByteSize(new TextEncoder().encode(file.text).length)}.`}
          {props.unsavedEdits ? ` ${UNSAVED_EDITS_NOT_INCLUDED}` : null}
        </DialogDescription>
      </DialogHeader>
      {file === null ? null : (
        <pre className="max-h-[60vh] overflow-y-auto font-mono text-ui-xs whitespace-pre-wrap wrap-anywhere">
          {file.text}
        </pre>
      )}
    </>
  );
}
