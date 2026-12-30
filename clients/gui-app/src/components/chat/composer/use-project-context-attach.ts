import { useCallback, useEffect, useMemo } from "react";
import type { ProjectContextAttach } from "@/components/chat/composer/project-context-attach-context";
import {
  useProjectContextHostSupport,
  useSyncProjectContextFile,
  type ContextFileBinding,
} from "@/components/home/composer/use-project-context-attachment";
import type { ComposerPasteEditorHandle } from "@/hooks/composer/use-composer-paste";
import { useIsMobileViewport } from "@/hooks/ui/use-mobile-viewport";
import type { ChatDraftAddress } from "@/lib/drafts/chat-draft-address";
import type { FileAttachmentUploadClient } from "@/lib/composer/file-attachment-upload";
import type { LandingProjectContext } from "@/lib/projects/landing-project-binding";
import {
  buildProjectContextFile,
  projectContextNodeIds,
} from "@/lib/projects/project-context-file";
import {
  EMPTY_COMPOSER_DRAFT,
  selectComposerDraft,
  useComposerDraftStore,
} from "@/stores/composer/composer-draft-store";
import {
  selectActiveTaskProject,
  useProjectsStore,
  useProjectsWritable,
} from "@/stores/projects/projects-store";

/** The active project the task is in, and what the draft asks of it. */
function useChatContextState(address: ChatDraftAddress) {
  const project = useProjectsStore((state) =>
    selectActiveTaskProject(state, address.epicId),
  );
  const marked = useComposerDraftStore(
    (state) =>
      selectComposerDraft(state.drafts, address)?.projectContextProjectId,
  );
  const hash = useComposerDraftStore(
    (state) => selectComposerDraft(state.drafts, address)?.projectContextHash,
  );
  return { project, marked, hash };
}

/**
 * The Attach control for the project's context: offered for a task filed in an
 * active project with something to send, and not on a phone, whose toolbar row
 * has no room for another control. `null` where nothing is offered.
 */
export function useProjectContextAttach(input: {
  readonly address: ChatDraftAddress;
  readonly attachFiles: (files: ReadonlyArray<File>) => void;
  readonly attaching: boolean;
  readonly hostId: string | null;
}): ProjectContextAttach | null {
  const { address, attachFiles, attaching, hostId } = input;
  const phone = useIsMobileViewport();
  const { project, marked, hash } = useChatContextState(address);
  const built = useMemo(
    () => (project === null ? null : buildProjectContextFile(project)),
    [project],
  );
  const support = useProjectContextHostSupport(hostId);
  const projectId = project?.id ?? null;
  const fileInDraft = useComposerDraftStore((state) => {
    const content = selectComposerDraft(state.drafts, address)?.content;
    return (
      content !== undefined &&
      hash !== undefined &&
      projectContextNodeIds(content, hash).length > 0
    );
  });
  // Asked for and still to come, or already there.
  const attached = marked === projectId && (hash === undefined || fileInDraft);
  return useMemo(() => {
    if (phone || built === null || projectId === null) return null;
    return {
      attach: () => {
        // The file attach itself says why this computer takes no file.
        if (support === "outdated") {
          attachFiles([
            new File([built.text], built.fileName, { type: "text/markdown" }),
          ]);
          return;
        }
        useComposerDraftStore
          .getState()
          .setProjectContext(address, projectId, undefined);
      },
      disabled: attaching || attached,
    };
  }, [
    address,
    attachFiles,
    attached,
    attaching,
    built,
    phone,
    projectId,
    support,
  ]);
}

/**
 * Keeps the context file a chat's draft asked for current until the message
 * goes, and never lets it follow the task to another project. Draws nothing: it
 * is a component so that only it redraws as the message is typed.
 */
export function ChatProjectContextFile(props: {
  readonly address: ChatDraftAddress;
  readonly editorRef: { readonly current: ComposerPasteEditorHandle | null };
  /** Counts the editors that have become ready. */
  readonly editorReadyTick: number;
  readonly attachFiles: (files: ReadonlyArray<File>) => void;
  readonly attaching: boolean;
  readonly client: FileAttachmentUploadClient | null;
  readonly hostId: string | null;
}): null {
  const { address, editorReadyTick } = props;
  const writable = useProjectsWritable();
  const { project, marked, hash } = useChatContextState(address);
  const content = useComposerDraftStore((state) => {
    const draft = selectComposerDraft(state.drafts, address);
    return draft?.projectContextProjectId === undefined
      ? EMPTY_COMPOSER_DRAFT.content
      : draft.content;
  });
  const projectId = project?.id ?? null;
  const binding = useMemo<ContextFileBinding | null>(() => {
    // A list not read yet says nothing about the task's project.
    if (marked === undefined || !writable) return null;
    return {
      projectId: marked === projectId ? marked : null,
      includeContext: true,
      context: hash === undefined ? null : { projectId: marked, hash },
    };
  }, [hash, marked, projectId, writable]);
  const record = useCallback(
    (context: LandingProjectContext | null) => {
      useComposerDraftStore
        .getState()
        .setProjectContext(
          address,
          context?.projectId ?? marked,
          context?.hash,
        );
    },
    [address, marked],
  );
  const noteEditorReady = useSyncProjectContextFile({
    binding,
    record,
    awaitingHost: false,
    editorRef: props.editorRef,
    content,
    attachFiles: props.attachFiles,
    attaching: props.attaching,
    client: props.client,
    hostId: props.hostId,
    disabled: false,
  });
  useEffect(() => {
    if (editorReadyTick > 0) noteEditorReady();
  }, [editorReadyTick, noteEditorReady]);
  return null;
}
