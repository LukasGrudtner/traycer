import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { selectHostFocusedRef } from "@/stores/tabs/selectors";
import { useTabsStore } from "@/stores/tabs/store";

/**
 * The new task the person is looking at, when it is in no project yet: the one
 * a project's "+" is for. `null` on any other tab.
 */
export function useUnfiledDraftOnScreen(): string | null {
  const draftId = useTabsStore((state) => {
    const ref = selectHostFocusedRef(state);
    return ref?.kind === "draft" ? ref.id : null;
  });
  const unfiled = useLandingDraftStore(
    (state) =>
      state.drafts.some((draft) => draft.id === draftId) &&
      (landingDraftProjectBinding(state, draftId)?.projectId ?? null) === null,
  );
  return unfiled ? draftId : null;
}
