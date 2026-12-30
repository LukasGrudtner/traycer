/** A message handed back from a task as a Start page draft of its own. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { bindReturnedDraftToTaskProject } from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const PROJECT = projectFixture({
  tasks: [
    { taskId: "task-1", title: "Task", addedAt: 1, startedByMainChat: false },
  ],
});

/** A message as the 1.5 app sent it, with the context as a paragraph. */
const SENT_BY_15: JsonContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        "<project-context>",
        "Background.",
        "",
        "# Project: Project A",
        "</project-context>",
      ].flatMap((text, index) => [
        ...(index === 0 ? [] : [{ type: "hardBreak" }]),
        ...(text === "" ? [] : [{ type: "text", text }]),
      ]),
    },
  ],
};

const PLAIN: JsonContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }],
};

function returnedDraft(sent: JsonContent): string | null | undefined {
  const draftId = useLandingDraftStore.getState().createDraft(null);
  bindReturnedDraftToTaskProject(draftId, "task-1", sent);
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
    ?.projectId;
}

function reset(): void {
  useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
  useProjectsStore.setState({ projects: [] });
  window.localStorage.clear();
}

beforeEach(() => {
  reset();
  useProjectsStore.setState({ projects: [PROJECT] });
});
afterEach(reset);

describe("bindReturnedDraftToTaskProject", () => {
  it("puts a draft that carried project context in the task's project", () => {
    expect(returnedDraft(SENT_BY_15)).toBe(PROJECT.id);
  });

  it("leaves a message that carried none in no project", () => {
    expect(returnedDraft(PLAIN)).toBeUndefined();
  });

  it("leaves the draft in no project when the task's project is archived", () => {
    useProjectsStore.setState({
      projects: [{ ...PROJECT, archived: true }],
    });

    expect(returnedDraft(SENT_BY_15)).toBeUndefined();
  });
});
