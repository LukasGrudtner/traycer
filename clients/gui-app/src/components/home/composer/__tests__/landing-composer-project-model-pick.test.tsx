/**
 * Looking through the real model picker is not choosing a model: a project's
 * default still applies afterwards, and a model clicked in the list is kept.
 */
import {
  draftSettings,
  nextDraftId,
  pickProject,
  renderStartPage,
  setUpComposerWorld,
  tearDownComposerWorld,
  toolbar,
} from "./project-composer-harness";
import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HarnessModelPicker } from "@/components/home/pickers/harness-model-picker";
import { chatMaxModeContextForToolbar } from "@/components/home/data/model-max-mode";
import { TooltipProvider } from "@/components/ui/tooltip";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

// The picker's provider-settings entry opens a modal through router actions,
// and there is no router here.
vi.mock("@/stores/tabs/use-system-tab-modal", () => ({
  useSystemTabModalActions: () => ({
    openSettings: vi.fn(),
    openHistory: vi.fn(),
    close: vi.fn(),
    setSection: vi.fn(),
  }),
}));

// Nothing is measured here, so the windowed list would draw no rows: draw all.
vi.mock("react-virtuoso", async () => {
  const React = await import("react");
  return {
    Virtuoso: (props: {
      readonly id: string | undefined;
      readonly role: string | undefined;
      readonly "aria-label": string | undefined;
      readonly totalCount: number;
      readonly itemContent: (index: number) => ReactNode;
    }) =>
      React.createElement(
        "div",
        { id: props.id, role: props.role, "aria-label": props["aria-label"] },
        ...Array.from({ length: props.totalCount }, (_, index) =>
          React.createElement(
            React.Fragment,
            { key: index },
            props.itemContent(index),
          ),
        ),
      ),
  };
});

function renderModelPicker(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <HarnessModelPicker
          withUltracode
          labelDisplay="responsive"
          store={toolbar()}
          maxModeContext={chatMaxModeContextForToolbar("medium", "")}
          withServiceTier
          withReasoning
          tuiOnly={false}
          lockedHarnessId={null}
          disabled={false}
          registerActivation={false}
          presentation={false}
          createProfileHostId={null}
          runTargetHostId={null}
          terminalLoginSurface={null}
          profileAdmission={null}
          embedding={null}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function shownModel(): { harnessId: string; modelSlug: string } {
  const { harnessId, modelSlug } = toolbar().getState().selection;
  return { harnessId, modelSlug };
}

describe("a project picked after using the model picker", () => {
  beforeEach(() => {
    setUpComposerWorld();
    useProjectsStore.setState({
      projects: [
        projectFixture({
          defaults: {
            harnessId: "codex",
            model: "gpt-6-astra",
            reasoningEffort: "high",
            permissionMode: "full_access",
            worktreeByFolderKey: {},
          },
        }),
      ],
    });
  });
  afterEach(tearDownComposerWorld);

  async function openPicker(): Promise<string> {
    const draftId = nextDraftId();
    useLandingDraftStore.getState().createDraftWithId(draftId, null);
    renderStartPage(draftId, null);
    await waitFor(() => {
      expect(shownModel()).toEqual({
        harnessId: "claude",
        modelSlug: "sonnet-5.5",
      });
    });
    renderModelPicker();
    await userEvent.click(screen.getByRole("button", { name: /sonnet-5\.5/ }));
    return draftId;
  }

  it("applies its model after the person only looked at the current provider", async () => {
    const draftId = await openPicker();
    await userEvent.click(screen.getByRole("tab", { name: /^claude/i }));
    await userEvent.keyboard("{Escape}");

    await pickProject("Project A");

    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        harnessId: "codex",
        model: "gpt-6-astra",
      });
    });
    expect(shownModel()).toEqual({
      harnessId: "codex",
      modelSlug: "gpt-6-astra",
    });
  });

  it("keeps the shown model once the person chose it in the list", async () => {
    const draftId = await openPicker();
    await userEvent.click(screen.getByRole("option", { name: /sonnet-5\.5/ }));

    await pickProject("Project A");

    // The permission mode arriving shows the defaults have been applied.
    await waitFor(() => {
      expect(toolbar().getState().permission).toBe("full_access");
    });
    expect(shownModel()).toEqual({
      harnessId: "claude",
      modelSlug: "sonnet-5.5",
    });
    expect(draftSettings(draftId)).toMatchObject({
      harnessId: "claude",
      model: "sonnet-5.5",
    });
  });
});
