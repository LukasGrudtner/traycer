import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { subscribeNegotiatedManifests } from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import { useHostReadinessController } from "@/components/layout/host-readiness-controller-context";
import type { ComposerPasteEditorHandle } from "@/hooks/composer/use-composer-paste";
import {
  cancelFileAttachmentUpload,
  hostFileAttachmentSupport,
  type FileAttachmentUploadClient,
} from "@/lib/composer/file-attachment-upload";
import { sha256Hex } from "@/lib/composer/landing-image-store";
import type {
  LandingProjectBinding,
  LandingProjectContext,
} from "@/lib/projects/landing-project-binding";
import {
  buildProjectContextFile,
  contentWithoutProjectContext,
  projectContextNodeIds,
} from "@/lib/projects/project-context-file";
import type { Project } from "@/lib/projects/project-model";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { setLandingDraftProjectContext } from "@/stores/projects/landing-project-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/** Whether the composer's computer takes the project's context file. */
export function useProjectContextHostSupport(
  hostId: string | null,
): "supported" | "outdated" | "unknown" {
  return useSyncExternalStore(subscribeNegotiatedManifests, () =>
    hostId === null ? "unknown" : hostFileAttachmentSupport(hostId),
  );
}

/** As {@link useContentWithoutProjectContext}, read once. */
export function draftContentWithoutProjectContext(
  draftId: string | null,
  content: JsonContent,
): JsonContent {
  const binding = landingDraftProjectBinding(
    useLandingDraftStore.getState(),
    draftId,
  );
  return contentWithoutProjectContext(content, binding?.context?.hash ?? null);
}

/**
 * `content` without the context file the app attached to `draftId`: what
 * decides whether the person has put anything in the draft.
 */
export function useContentWithoutProjectContext(
  draftId: string | null,
  content: JsonContent,
): JsonContent {
  const hash = useLandingDraftStore(
    (state) =>
      landingDraftProjectBinding(state, draftId)?.context?.hash ?? null,
  );
  return useMemo(
    () => contentWithoutProjectContext(content, hash),
    [content, hash],
  );
}

/** A project's context file, hashed as its node will be. */
interface PreparedContextFile extends LandingProjectContext {
  readonly file: File;
}

function usePreparedContextFile(
  project: Project | null,
): PreparedContextFile | null {
  const [hashed, setHashed] = useState<{
    readonly of: Project;
    readonly prepared: PreparedContextFile;
  } | null>(null);
  useEffect(() => {
    if (project === null) return;
    const built = buildProjectContextFile(project);
    if (built === null) return;
    let superseded = false;
    const file = new File([built.text], built.fileName, {
      type: "text/markdown",
    });
    void sha256Hex(new TextEncoder().encode(built.text)).then((hash) => {
      if (superseded) return;
      setHashed({
        of: project,
        prepared: { projectId: project.id, hash, file },
      });
    });
    return () => {
      superseded = true;
    };
  }, [project]);
  return hashed !== null && hashed.of === project ? hashed.prepared : null;
}

/** What the draft's context file needs next, `null` for nothing. */
type ContextStep =
  | { readonly kind: "record"; readonly context: LandingProjectContext }
  /** Takes the recorded file out, and its record with it. */
  | { readonly kind: "remove"; readonly hash: string }
  /** Takes out a file that landed after the draft had left its project. */
  | { readonly kind: "discard"; readonly hash: string }
  | { readonly kind: "attach"; readonly prepared: PreparedContextFile }
  | null;

/**
 * The attach asked for, while it stands. It is asked once per project and
 * editor; once the draft is for another project and nothing is on its way, it
 * is given up, so picking the first project again asks again.
 */
function standingRequest(
  request: PreparedContextFile | null,
  draft: {
    readonly projectId: string | null;
    readonly content: JsonContent;
    readonly attaching: boolean;
  },
): PreparedContextFile | null {
  if (request === null || draft.attaching) return request;
  if (request.projectId === draft.projectId) return request;
  // One that landed is kept until it is taken out.
  return holdsContextFile(draft.content, request.hash) ? request : null;
}

/** What a requested file needs once it is in the document, unrecorded. */
function landedStep(
  requested: PreparedContextFile | null,
  binding: LandingProjectBinding | null,
  content: JsonContent,
): ContextStep {
  if (requested === null || binding?.context?.hash === requested.hash) {
    return null;
  }
  // A file counts as attached only once its node is in the document.
  if (!holdsContextFile(content, requested.hash)) return null;
  return requested.projectId === binding?.projectId
    ? recordStep(requested)
    : { kind: "discard", hash: requested.hash };
}

function nextContextStep(input: {
  readonly binding: LandingProjectBinding | null;
  readonly content: JsonContent;
  readonly requested: PreparedContextFile | null;
  readonly prepared: PreparedContextFile | null;
  /** The draft names a project the store does not hold: its file is left. */
  readonly projectMissing: boolean;
}): ContextStep {
  const { binding, content, requested, prepared, projectMissing } = input;
  const landed = landedStep(requested, binding, content);
  if (landed !== null) return landed;
  if (binding === null || projectMissing) return null;
  if (binding.context !== null) {
    return binding.context.projectId === binding.projectId
      ? null
      : { kind: "remove", hash: binding.context.hash };
  }
  if (prepared === null || prepared.projectId !== binding.projectId) {
    return null;
  }
  // A document restored ahead of its record already holds the file.
  if (holdsContextFile(content, prepared.hash)) return recordStep(prepared);
  return requested?.projectId === prepared.projectId
    ? null
    : { kind: "attach", prepared };
}

function recordStep(file: PreparedContextFile): ContextStep {
  return {
    kind: "record",
    context: { projectId: file.projectId, hash: file.hash },
  };
}

function holdsContextFile(content: JsonContent, hash: string): boolean {
  return projectContextNodeIds(content, hash).length > 0;
}

function removeContextFile(
  editor: ComposerPasteEditorHandle,
  hash: string,
): void {
  for (const id of projectContextNodeIds(editor.getJSON(), hash)) {
    cancelFileAttachmentUpload(id);
    editor.settleFileAttachment(id, { kind: "remove" });
  }
}

/**
 * Keeps the draft's context file in step with its project: attached once for
 * the project the draft is for, and taken out when the draft moves to another
 * project or to none. Returns what the editor calls once it is ready.
 */
export function useProjectContextAttachment(input: {
  readonly draftId: string | null;
  readonly editorRef: { readonly current: ComposerPasteEditorHandle | null };
  readonly content: JsonContent;
  readonly attachFiles: (files: ReadonlyArray<File>) => void;
  /** Whether picked files are still on their way into the document. */
  readonly attaching: boolean;
  /** The client the file is sent on: with none, nothing can be attached. */
  readonly client: FileAttachmentUploadClient | null;
  readonly hostId: string | null;
  readonly disabled: boolean;
}): () => void {
  const { draftId, editorRef, content, attachFiles, attaching } = input;
  const { client, hostId, disabled } = input;
  const binding = useLandingDraftStore((state) =>
    landingDraftProjectBinding(state, draftId),
  );
  const projectId = binding?.projectId ?? null;
  const project = useProjectsStore((state) =>
    projectId === null ? null : selectProject(state, projectId),
  );
  const projectMissing = projectId !== null && project === null;
  const prepared = usePreparedContextFile(project);
  const support = useProjectContextHostSupport(hostId);
  const hostStarting = useHostReadinessController().startPageAwaitingHost;
  // An attach the computer would refuse says so in a toast; wait instead.
  const canSend = client !== null && support === "supported" && !hostStarting;
  const [editorCount, setEditorCount] = useState(0);
  const requestedRef = useRef<PreparedContextFile | null>(null);

  useEffect(() => {
    if (draftId === null) return;
    const requested = standingRequest(requestedRef.current, {
      projectId,
      content,
      attaching,
    });
    requestedRef.current = requested;
    const step = nextContextStep({
      binding,
      content,
      requested,
      prepared,
      projectMissing,
    });
    if (step === null) return;
    if (step.kind === "record") {
      setLandingDraftProjectContext(draftId, step.context);
      return;
    }
    const editor = editorRef.current;
    if (disabled || editorCount === 0 || editor === null || !editor.isReady()) {
      return;
    }
    if (step.kind === "attach") {
      if (attaching || !canSend) return;
      requestedRef.current = step.prepared;
      attachFiles([step.prepared.file]);
      return;
    }
    removeContextFile(editor, step.hash);
    requestedRef.current = null;
    if (step.kind === "remove") setLandingDraftProjectContext(draftId, null);
  }, [
    attachFiles,
    attaching,
    binding,
    canSend,
    content,
    disabled,
    draftId,
    editorCount,
    editorRef,
    prepared,
    projectId,
    projectMissing,
  ]);

  // A new editor drops an insertion aimed at the one before, so ask again.
  return useCallback(() => {
    requestedRef.current = null;
    setEditorCount((count) => count + 1);
  }, []);
}
