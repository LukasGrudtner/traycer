import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  isProjectDraftDirty,
  type ProjectDraft,
  type ProjectNoteDraft,
} from "@/components/projects/project-draft";
import { ProjectContextPreviewDialog } from "@/components/projects/project-context-preview-dialog";
import { ProjectDraftActions } from "@/components/projects/project-draft-actions";
import { Button } from "@/components/ui/button";
import { ConfirmDestructiveDialog } from "@/components/ui/confirm-destructive-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  type Project,
  type ProjectNote,
} from "@/lib/projects/project-model";
import { useProjectsStore } from "@/stores/projects/projects-store";

const UNTITLED_NOTE = "Untitled note";

interface EditorProps {
  readonly project: Project;
  readonly draft: ProjectDraft | null;
  readonly onDraftChange: (draft: ProjectDraft | null) => void;
}

export function ProjectKnowledgeTab(
  props: EditorProps & {
    /** The open note; `null` is the instructions. */
    readonly noteId: string | null;
    readonly onSelectNote: (noteId: string | null) => void;
    /** Runs the action once any unsaved edit may be dropped. */
    readonly leave: (action: () => void) => void;
  },
) {
  const { project } = props;
  const note = project.notes.find((entry) => entry.id === props.noteId) ?? null;
  const openId = note?.id ?? null;
  const full = project.notes.length >= PROJECT_NOTES_MAX_COUNT;
  const [previewing, setPreviewing] = useState(false);

  function select(noteId: string | null) {
    if (noteId === openId) return;
    props.leave(() => props.onSelectNote(noteId));
  }

  function addNote() {
    props.leave(() => {
      const noteId = crypto.randomUUID();
      const saved = useProjectsStore.getState().upsertProjectNote({
        projectId: project.id,
        noteId,
        title: "",
        body: "",
        includeInNewTasks: true,
        source: null,
        now: Date.now(),
      });
      if (saved) props.onSelectNote(noteId);
    });
  }

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <nav
        aria-label="Knowledge"
        className="w-full space-y-0.5 md:w-1/3 md:max-w-64"
      >
        <Button
          type="button"
          variant="ghost"
          size="nav-row"
          className="w-full"
          aria-pressed={openId === null}
          onClick={() => select(null)}
        >
          Instructions
        </Button>
        <div className="flex items-center justify-between gap-2 px-2 pt-2">
          <h3 className="text-ui-xs font-medium text-muted-foreground">
            Notes
          </h3>
          {project.archived ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Add note"
              disabled={full}
              onClick={addNote}
            >
              <Plus />
            </Button>
          )}
        </div>
        {project.notes.map((entry) => (
          <Button
            key={entry.id}
            type="button"
            variant="ghost"
            size="nav-row"
            className="w-full"
            aria-pressed={openId === entry.id}
            onClick={() => select(entry.id)}
          >
            <span className="min-w-0 flex-1 truncate text-left">
              {entry.title.length > 0 ? entry.title : UNTITLED_NOTE}
            </span>
            <span className="text-ui-xs text-muted-foreground">
              {entry.includeInNewTasks ? "Included" : "Reference"}
            </span>
          </Button>
        ))}
        {full && !project.archived ? (
          <p className="px-2 text-ui-xs text-muted-foreground">
            A project can have up to {PROJECT_NOTES_MAX_COUNT} notes.
          </p>
        ) : null}
        <div className="pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => setPreviewing(true)}
          >
            Preview file
          </Button>
        </div>
      </nav>
      <ProjectContextPreviewDialog
        project={project}
        unsavedEdits={isProjectDraftDirty(project, props.draft)}
        open={previewing}
        onOpenChange={setPreviewing}
      />
      <div className="min-w-0 flex-1 space-y-3">
        {note === null ? (
          <InstructionsEditor
            project={project}
            draft={props.draft}
            onDraftChange={props.onDraftChange}
          />
        ) : (
          <NoteEditor
            key={note.id}
            project={project}
            note={note}
            draft={props.draft}
            onDraftChange={props.onDraftChange}
            onDeleted={() => props.onSelectNote(null)}
          />
        )}
      </div>
    </div>
  );
}

function InstructionsEditor(props: EditorProps) {
  const { project, draft } = props;
  const id = useId();
  const body =
    draft?.kind === "instructions" ? draft.body : project.instructions;

  return (
    <>
      <Label htmlFor={id}>Instructions</Label>
      <Textarea
        id={id}
        className="min-h-48"
        maxLength={PROJECT_INSTRUCTIONS_MAX_LENGTH}
        readOnly={project.archived}
        value={body}
        onChange={(event) =>
          props.onDraftChange({
            kind: "instructions",
            body: event.target.value,
          })
        }
      />
      <CharacterCount
        length={body.length}
        max={PROJECT_INSTRUCTIONS_MAX_LENGTH}
      />
      <SentWithNewTasks />
      {project.archived ? null : (
        <ProjectDraftActions
          dirty={isProjectDraftDirty(project, draft)}
          canSave
          onSave={() => {
            const saved = useProjectsStore.getState().setProjectInstructions({
              projectId: project.id,
              instructions: body,
              now: Date.now(),
            });
            if (saved) props.onDraftChange(null);
          }}
          onDiscard={() => props.onDraftChange(null)}
        />
      )}
    </>
  );
}

function NoteEditor(
  props: EditorProps & {
    readonly note: ProjectNote;
    readonly onDeleted: () => void;
  },
) {
  const { project, note, draft } = props;
  const titleId = useId();
  const bodyId = useId();
  const includeId = useId();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const values: ProjectNoteDraft =
    draft?.kind === "note" && draft.noteId === note.id
      ? draft
      : {
          kind: "note",
          noteId: note.id,
          title: note.title,
          body: note.body,
          includeInNewTasks: note.includeInNewTasks,
        };

  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={titleId}>Title</Label>
        <Input
          id={titleId}
          placeholder={UNTITLED_NOTE}
          maxLength={PROJECT_NOTE_TITLE_MAX_LENGTH}
          readOnly={project.archived}
          value={values.title}
          onChange={(event) =>
            props.onDraftChange({ ...values, title: event.target.value })
          }
        />
        {note.source === null ? null : (
          <p className="text-ui-xs wrap-anywhere text-muted-foreground">
            From “{note.source.artifactTitle}”
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={bodyId}>Note</Label>
        <Textarea
          id={bodyId}
          className="min-h-48"
          maxLength={PROJECT_NOTE_BODY_MAX_LENGTH}
          readOnly={project.archived}
          value={values.body}
          onChange={(event) =>
            props.onDraftChange({ ...values, body: event.target.value })
          }
        />
        <CharacterCount
          length={values.body.length}
          max={PROJECT_NOTE_BODY_MAX_LENGTH}
        />
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id={includeId}
          disabled={project.archived}
          checked={values.includeInNewTasks}
          onCheckedChange={(includeInNewTasks) =>
            props.onDraftChange({ ...values, includeInNewTasks })
          }
        />
        <Label htmlFor={includeId}>Include in new tasks</Label>
      </div>
      {values.includeInNewTasks ? <SentWithNewTasks /> : null}
      {project.archived ? null : (
        <div className="flex flex-wrap justify-between gap-2">
          <ProjectDraftActions
            dirty={isProjectDraftDirty(project, draft)}
            canSave
            onSave={() => {
              const saved = useProjectsStore.getState().upsertProjectNote({
                projectId: project.id,
                noteId: note.id,
                title: values.title,
                body: values.body,
                includeInNewTasks: values.includeInNewTasks,
                source: note.source,
                now: Date.now(),
              });
              if (saved) props.onDraftChange(null);
            }}
            onDiscard={() => props.onDraftChange(null)}
          />
          <Button
            type="button"
            variant="destructive-ghost"
            size="sm"
            onClick={() => setConfirmingDelete(true)}
          >
            <Trash2 />
            Delete note
          </Button>
        </div>
      )}
      <ConfirmDestructiveDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title="Delete note?"
        description={`“${note.title.length > 0 ? note.title : UNTITLED_NOTE}” will be deleted.`}
        cascadeSummary={null}
        actionLabel="Delete"
        isPending={false}
        blockedReason={null}
        onConfirm={() => {
          setConfirmingDelete(false);
          const removed = useProjectsStore.getState().removeProjectNote({
            projectId: project.id,
            noteId: note.id,
            now: Date.now(),
          });
          if (!removed) return;
          props.onDraftChange(null);
          props.onDeleted();
        }}
      />
    </>
  );
}

function CharacterCount(props: {
  readonly length: number;
  readonly max: number;
}) {
  return (
    <p className="text-ui-xs text-muted-foreground">
      {props.length.toLocaleString()} / {props.max.toLocaleString()} characters
    </p>
  );
}

function SentWithNewTasks() {
  return (
    <p className="text-ui-xs text-muted-foreground">
      Sent as an attached file with the first message of each new task in this
      project.
    </p>
  );
}
