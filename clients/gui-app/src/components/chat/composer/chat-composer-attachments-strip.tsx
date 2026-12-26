import type { ReactNode } from "react";
import { CanvasAnnotationDraftTarget } from "@/components/canvas-artifact/canvas-annotation-draft-target";
import type { JsonContent } from "@traycer/protocol/common/registry";

import {
  AttachmentStrip,
  NO_SESSION_OBJECT_URL,
} from "@/components/chat/composer/attachments/attachment-strip";
import { BrowserAnnotationCard } from "@/components/chat/composer/browser-annotation-card";
import { AppMessageDraftPill } from "@/components/chat/composer/app-message-draft-pill";
import { QueueEditDraftPill } from "@/components/chat/composer/queue-edit-draft-pill";
import { useChatContextProject } from "@/components/chat/composer/use-project-context-attach";
import { ProjectContextChip } from "@/components/projects/project-context-chip";
import { useLandingImageFetcher } from "@/hooks/composer/use-landing-image-fetcher";
import { useChatImageFetcher } from "@/lib/attachments/use-chat-image-fetcher";
import { scheduleLandingImageReconcile } from "@/lib/composer/landing-image-gc";
import { sessionObjectUrl } from "@/lib/composer/landing-image-store";
import { useComposerDraftStore } from "@/stores/composer/composer-draft-store";

interface ChatComposerAttachmentsStripProps {
  readonly content: JsonContent;
  readonly taskId: string | null;
  /** The task whose project's context the next message may carry. */
  readonly epicId: string | null;
  /** The inline editor's context chip: its mark is not in the draft store. */
  readonly editedContextChip: ReactNode | null;
  readonly editingQueueItemId: string | null;
  readonly onCancelQueueEdit: (() => void) | null;
  readonly onRemoveImage: (id: string) => void;
}

export function ChatComposerAttachmentsStrip(
  props: ChatComposerAttachmentsStripProps,
) {
  // Chat-plane bytes for hash-only chips, scoped by the surrounding tile's
  // `ChatAttachmentScopeContext` - the same chat the composer posts into.
  const fetcher = useChatImageFetcher();
  const annotationImageFetcher = useLandingImageFetcher();
  const taskId = props.taskId;
  const contextProject = useChatContextProject(taskId, props.epicId);
  const browserAnnotations = useComposerDraftStore(
    (state) =>
      (taskId === null ? null : state.drafts[taskId]?.browserAnnotations) ??
      EMPTY_ANNOTATIONS,
  );
  const removeBrowserAnnotation = (annotationId: string) => {
    if (taskId === null) return;
    useComposerDraftStore
      .getState()
      .removeBrowserAnnotation(taskId, annotationId);
    scheduleLandingImageReconcile();
  };
  return (
    <>
      <QueueEditDraftPill
        editingQueueItemId={props.editingQueueItemId}
        onCancel={props.onCancelQueueEdit}
      />
      {taskId === null ? null : <AppMessageDraftPill chatId={taskId} />}
      <AttachmentStrip
        content={props.content}
        onRemoveImage={props.onRemoveImage}
        fetcher={fetcher}
        sessionObjectUrl={NO_SESSION_OBJECT_URL}
        leadingAttachments={
          browserAnnotations.length === 0 &&
          contextProject === null &&
          props.editedContextChip === null ? undefined : (
            <>
              {props.editedContextChip}
              {contextProject === null || taskId === null ? null : (
                <ProjectContextChip
                  project={contextProject}
                  onLeaveOut={() => {
                    useComposerDraftStore
                      .getState()
                      .setProjectContextProject(taskId, null);
                  }}
                />
              )}
              {browserAnnotations.length === 0 ? null : (
                <div
                  data-testid="browser-annotation-cards"
                  className="contents"
                >
                  {browserAnnotations.map((record) => (
                    <BrowserAnnotationCard
                      key={record.annotationId}
                      record={record}
                      targetControl={
                        record.source.kind === "canvas" && taskId !== null ? (
                          <CanvasAnnotationDraftTarget
                            chatId={taskId}
                            record={record}
                          />
                        ) : undefined
                      }
                      onRemove={removeBrowserAnnotation}
                      imageFetcher={annotationImageFetcher}
                      sessionObjectUrl={sessionObjectUrl}
                    />
                  ))}
                </div>
              )}
            </>
          )
        }
      />
    </>
  );
}

const EMPTY_ANNOTATIONS: readonly never[] = [];
