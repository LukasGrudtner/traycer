import { useState } from "react";
import { PromotableModalFrame } from "@/components/layout/dialogs/promotable-modal-frame";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import {
  isProjectDraftDirty,
  type ProjectDraft,
} from "@/components/projects/project-draft";
import { ProjectKnowledgeTab } from "@/components/projects/project-knowledge-tab";
import { ProjectRepositoriesTab } from "@/components/projects/project-repositories-tab";
import { ProjectSettingsTab } from "@/components/projects/project-settings-tab";
import { ProjectTasksTab } from "@/components/projects/project-tasks-tab";
import { Button } from "@/components/ui/button";
import { ConfirmDestructiveDialog } from "@/components/ui/confirm-destructive-dialog";
import { Dialog } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Project } from "@/lib/projects/project-model";
import {
  useProjectSurfaceStore,
  type ProjectPageRequest,
  type ProjectPageTab,
} from "@/stores/projects/project-surface-store";

const PROJECT_PAGE_TABS: readonly ProjectPageTab[] = [
  "tasks",
  "knowledge",
  "repositories",
  "settings",
];

export function ProjectPage(props: {
  readonly project: Project;
  readonly request: ProjectPageRequest;
}) {
  const { project, request } = props;
  const openProjectPage = useProjectSurfaceStore(
    (state) => state.openProjectPage,
  );
  const closeProjectPage = useProjectSurfaceStore(
    (state) => state.closeProjectPage,
  );
  const requestNewTask = useProjectSurfaceStore(
    (state) => state.requestNewTask,
  );
  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  const [tab, setTab] = useState(request.tab);
  const [noteId, setNoteId] = useState(request.noteId);
  // Each request is applied once, so later picks on the page win. One naming a
  // note is dropped over an unsaved edit: showing that note would hide the
  // edit and hand it to the other note's Save and Discard.
  const [heardRequest, setHeardRequest] = useState(request);
  if (request !== heardRequest) {
    setHeardRequest(request);
    if (request.noteId === null) {
      setTab(request.tab);
    } else if (!isProjectDraftDirty(project, draft)) {
      setTab(request.tab);
      setNoteId(request.noteId);
    }
  }
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  function leave(action: () => void) {
    if (isProjectDraftDirty(project, draft)) {
      setPendingLeave(() => action);
      return;
    }
    setDraft(null);
    action();
  }

  function close() {
    leave(closeProjectPage);
  }

  function newTask() {
    leave(() => {
      requestNewTask(project.id, crypto.randomUUID());
      closeProjectPage();
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PromotableModalFrame
        icon={<OrganizationDot color={project.color} />}
        title={project.name}
        contentClassName="h-[80vh] w-[80vw] max-w-[min(95vw,64rem)] max-md:h-safe-dvh max-md:w-safe-dvw max-md:max-w-none max-md:rounded-none"
        dataAttributes={{ "data-testid": "project-page" }}
        promote={null}
        closeTestId="project-page-close"
        onClose={close}
        onEscapeKeyDown={() => undefined}
        // The frame takes focus, not the first title-bar control.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.target instanceof HTMLElement) event.target.focus();
        }}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {project.description.length > 0 ? (
            <p className="px-4 pt-3 text-ui-sm wrap-anywhere text-muted-foreground">
              {project.description}
            </p>
          ) : null}
          {project.archived ? (
            <p className="px-4 pt-3 text-ui-sm text-muted-foreground">
              This project is archived. Restore it in Settings to make changes.
            </p>
          ) : null}
          <Tabs
            value={tab}
            onValueChange={(value) => {
              const pressed = PROJECT_PAGE_TABS.find(
                (entry) => entry === value,
              );
              if (pressed !== undefined) {
                leave(() => openProjectPage(project.id, pressed));
              }
            }}
            className="min-h-0 flex-1 gap-0"
          >
            <div className="flex min-w-0 items-center gap-2 px-4 pt-2">
              <TabsList variant="line" className="min-w-0 flex-1">
                <TabsTrigger value="tasks">
                  Tasks {project.tasks.length}
                </TabsTrigger>
                <TabsTrigger value="knowledge">Knowledge</TabsTrigger>
                <TabsTrigger value="repositories">
                  Repositories {project.folders.length}
                </TabsTrigger>
                <TabsTrigger value="settings">Settings</TabsTrigger>
              </TabsList>
              {project.archived ? null : (
                <Button
                  type="button"
                  size="sm"
                  className="shrink-0"
                  onClick={newTask}
                >
                  New task
                </Button>
              )}
            </div>
            <TabsContent value="tasks" className="min-h-0 overflow-y-auto p-4">
              <ProjectTasksTab project={project} onNewTask={newTask} />
            </TabsContent>
            <TabsContent
              value="knowledge"
              className="min-h-0 overflow-y-auto p-4"
            >
              <ProjectKnowledgeTab
                project={project}
                draft={draft}
                onDraftChange={setDraft}
                noteId={noteId}
                onSelectNote={setNoteId}
                leave={leave}
              />
            </TabsContent>
            <TabsContent
              value="repositories"
              className="min-h-0 overflow-y-auto p-4"
            >
              <ProjectRepositoriesTab project={project} />
            </TabsContent>
            <TabsContent
              value="settings"
              className="min-h-0 overflow-y-auto p-4"
            >
              <ProjectSettingsTab
                project={project}
                draft={draft}
                onDraftChange={setDraft}
                leave={leave}
              />
            </TabsContent>
          </Tabs>
        </div>
        <ConfirmDestructiveDialog
          open={pendingLeave !== null}
          onOpenChange={(open) => {
            if (!open) setPendingLeave(null);
          }}
          title="Discard changes?"
          description="Your unsaved edits will be lost."
          cascadeSummary={null}
          actionLabel="Discard"
          isPending={false}
          blockedReason={null}
          onConfirm={() => {
            setPendingLeave(null);
            setDraft(null);
            pendingLeave?.();
          }}
        />
      </PromotableModalFrame>
    </Dialog>
  );
}
