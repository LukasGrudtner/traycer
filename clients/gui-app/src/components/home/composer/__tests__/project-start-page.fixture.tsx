/**
 * The start page of a draft in a project, for suites on the real-actions
 * composer harness.
 */
import "./landing-composer-real-actions-harness-core";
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
 * The start page as the draft surface draws it: the composer has no draft id
 * until the page's draft exists, the project chip and line always have one.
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
