import type { ReactNode } from "react";
import {
  LandingProjectNotice,
  LandingProjectPicker,
} from "@/components/home/composer/landing-project-picker";
import {
  useLandingDraftShell,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { LandingComposer } from "../landing-composer";

/**
 * The start page as the draft surface draws it. Not the shared fixture: that
 * one brings the real-actions harness, whose stand-ins would replace these.
 */
export function StartPage(props: { readonly pageDraftId: string }): ReactNode {
  const { pageDraftId } = props;
  const draftId = useLandingDraftStore((state) =>
    state.drafts.some((draft) => draft.id === pageDraftId) ? pageDraftId : null,
  );
  const shell = useLandingDraftShell(draftId);
  return (
    <>
      <LandingComposer
        draftId={draftId}
        pendingCreateId={draftId === null ? pageDraftId : null}
        initialSettings={shell.settings}
        workspaceControls={() => null}
      />
      <LandingProjectPicker draftId={pageDraftId} disabled={false} />
      <LandingProjectNotice draftId={pageDraftId} />
    </>
  );
}
