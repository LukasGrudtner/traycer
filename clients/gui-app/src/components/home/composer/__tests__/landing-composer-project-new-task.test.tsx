/**
 * "New task" from a project twice, through the real request consumer, new-task
 * action and composer. The navigation is stood in for by a mock that answers
 * the new-draft intent by minting the draft.
 */
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { UseNavigateResult } from "@tanstack/react-router";
import {
  HOST_ID,
  sharedComposerMocks,
} from "./landing-composer-real-actions-harness";
import {
  APPLIED_CODEX,
  CODEX_DEFAULTS,
  draftSettings,
  expectShownModel,
  renderWithQueries,
} from "./project-defaults.fixture";
import { StartPage } from "./project-start-page.fixture";
import { ProjectNewTaskHost } from "@/components/projects/project-new-task-host";
import {
  __resetNewTaskActionsForTesting,
  registerNewTaskTarget,
} from "@/components/task-bots/new-conversation-actions";
import { mountTestSelectionAuthority } from "@/lib/host/test-support/selection-authority-fixture";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { draftRuntimeRegistry } from "@/stores/home/draft-runtime-registry";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

vi.mock("@/lib/tab-navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  navigateToTabIntent: (
    _navigate: unknown,
    intent: { readonly kind: string },
  ) => {
    if (intent.kind === "new-draft") {
      useLandingDraftStore.getState().createDraft(null);
    }
  },
}));

const navigate: UseNavigateResult<string> = vi.fn();
const { host } = sharedComposerMocks();

function ActiveStartPage(): ReactNode {
  const draftId = useLandingDraftStore((state) => state.activeDraftId);
  return draftId === null ? null : <StartPage pageDraftId={draftId} />;
}

function requestNewTask(requestId: string): void {
  act(() => {
    useProjectSurfaceStore.getState().requestNewTask("project-a", requestId);
  });
}

function resetNewTask(): void {
  useProjectSurfaceStore.setState({ newTaskRequest: null });
  useProjectsStore.setState({ projects: [] });
  draftRuntimeRegistry.resetForTesting();
  __resetNewTaskActionsForTesting();
}

beforeEach(resetNewTask);
afterEach(resetNewTask);

describe("New task from a project", () => {
  it("applies the project's default model as it is at each press, on a reused draft too", async () => {
    mountTestSelectionAuthority({
      hosts: [
        {
          hostId: HOST_ID,
          kind: "local",
          teamOwned: false,
          route: "relay" as const,
        },
      ],
      localHostId: HOST_ID,
      readyComputers: [HOST_ID],
    });
    host.codexAvailable = true;
    useProjectsStore.setState({
      projects: [
        projectFixture({
          defaults: {
            ...CODEX_DEFAULTS,
            harnessId: "claude",
            model: "sonnet-5.5",
          },
        }),
      ],
    });
    registerNewTaskTarget({ navigate });
    renderWithQueries(
      <>
        <ProjectNewTaskHost />
        <ActiveStartPage />
      </>,
    );

    requestNewTask("request-1");
    const draftId = useLandingDraftStore.getState().activeDraftId;
    if (draftId === null) throw new Error("expected a draft");
    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        harnessId: "claude",
        reasoningEffort: "high",
      });
    });

    act(() => {
      useProjectsStore.getState().setProjectDefaults({
        projectId: "project-a",
        defaults: CODEX_DEFAULTS,
        now: 2,
      });
    });
    requestNewTask("request-2");

    expect(useLandingDraftStore.getState().drafts).toHaveLength(1);
    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject(APPLIED_CODEX);
    });
    expectShownModel("codex", "gpt-6-astra");
  });
});
