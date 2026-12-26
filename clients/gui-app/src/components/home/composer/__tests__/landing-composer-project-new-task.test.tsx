/**
 * "New task" from a project, through the real request consumer, the New Task
 * intent, tab navigation and composer, on the phone's one reused draft.
 */
import {
  draftSettings,
  renderStartPage,
  setUpComposerWorld,
  tearDownComposerWorld,
  toolbar,
} from "./project-composer-harness";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectNewTaskHost } from "@/components/projects/project-new-task-host";
import { setMobileApp } from "@/lib/mobile-app";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { ProjectTaskDefaults } from "@/lib/projects/project-model";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const CLAUDE_HIGH: ProjectTaskDefaults = {
  harnessId: "claude",
  model: "sonnet-5.5",
  reasoningEffort: "high",
  permissionMode: "full_access",
  worktreeByFolderKey: {},
};

beforeEach(() => {
  setUpComposerWorld();
  setMobileApp(true);
});
afterEach(() => {
  tearDownComposerWorld();
  setMobileApp(false);
});

function requestNewTask(requestId: string): void {
  act(() => {
    useProjectSurfaceStore.getState().requestNewTask("project-a", requestId);
  });
}

describe("New task from a project", () => {
  it("applies the project's default model as it is at each press, on a reused draft too", async () => {
    useProjectsStore.setState({
      projects: [projectFixture({ defaults: CLAUDE_HIGH })],
    });
    const draftId = useLandingDraftStore.getState().createDraft(null);
    renderStartPage(draftId, <ProjectNewTaskHost />);

    requestNewTask("request-1");
    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        harnessId: "claude",
        reasoningEffort: "high",
      });
    });

    act(() => {
      useProjectsStore.setState({
        projects: [
          projectFixture({
            defaults: {
              ...CLAUDE_HIGH,
              harnessId: "codex",
              model: "gpt-6-astra",
            },
          }),
        ],
      });
    });
    requestNewTask("request-2");

    expect(useLandingDraftStore.getState().drafts).toHaveLength(1);
    await waitFor(() => {
      expect(draftSettings(draftId)).toMatchObject({
        harnessId: "codex",
        model: "gpt-6-astra",
      });
    });
    await waitFor(() => {
      expect(toolbar().getState().selection.modelSlug).toBe("gpt-6-astra");
    });
  });
});
