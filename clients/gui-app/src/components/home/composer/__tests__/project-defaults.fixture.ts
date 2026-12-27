/**
 * Defaults, reads and actions for suites of a project's defaults on the
 * real-actions composer harness, which has to be imported first.
 */
import { HOST_ID, toolbar } from "./landing-composer-real-actions-harness-core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect } from "vitest";
import { createElement, type ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";
import { hashAppQueryKey } from "@/lib/query/query-key-hash";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { useLandingProjectStore } from "@/stores/projects/landing-project-store";

export const CODEX_DEFAULTS: ProjectTaskDefaults = {
  harnessId: "codex",
  model: "gpt-6-astra",
  reasoningEffort: "high",
  permissionMode: "full_access",
  worktreeByFolderKey: {},
};

export const APPLIED_CODEX = {
  harnessId: "codex",
  model: "gpt-6-astra",
  reasoningEffort: "high",
  permissionMode: "full_access",
};

export function renderWithQueries(ui: ReactNode): void {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, queryKeyHashFn: hashAppQueryKey },
      mutations: { retry: false },
    },
  });
  render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(TooltipProvider, null, ui),
    ),
  );
}

export async function pickProject(name: string): Promise<void> {
  await userEvent.click(screen.getByTestId("landing-project-chip"));
  await userEvent.click(await screen.findByRole("menuitemradio", { name }));
}

export function draftSettings(draftId: string): unknown {
  return useLandingDraftStore
    .getState()
    .drafts.find((draft) => draft.id === draftId)?.settings;
}

export function lastUsed(): unknown {
  return useComposerRunSettingsStore.getState().getGlobalRunSettings(HOST_ID);
}

export function queuedFor(draftId: string): string | undefined {
  return useLandingProjectStore.getState().queuedDefaultsByDraftId[draftId];
}

export function expectShownModel(harnessId: string, modelSlug: string): void {
  expect(toolbar().getState().selection).toMatchObject({
    harnessId,
    modelSlug,
  });
}
