/**
 * Filing the task of a draft that is for a project, through the real composer,
 * its real send actions and the real draft and project stores.
 */
import {
  computer,
  createTerminalAgent,
  creates,
  doc,
  nextDraftId,
  renderStartPage,
  send,
  setUpComposerWorld,
  startTerminalAgent,
  tearDownComposerWorld,
  valueAt,
  write,
} from "./project-composer-harness";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostTransportFailureError } from "@traycer-clients/shared/host-transport/host-messenger";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import type { ProjectTask } from "@/lib/projects/project-model";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

/** A first line of 130 characters after its indent, then a second line. */
const PROMPT = doc([`   ${"x".repeat(130)}`, "second line"]);

function projectDraft(): string {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  setLandingDraftProject(draftId, "project-a");
  renderStartPage(draftId, null);
  write(PROMPT);
  return draftId;
}

async function sent(count: number): Promise<string> {
  await waitFor(() => {
    expect(creates()).toHaveLength(count);
  });
  const epicId = valueAt(creates()[count - 1], ["epic", "id"]);
  if (typeof epicId !== "string") throw new Error("expected a task id");
  return epicId;
}

/** Lets the settlement of an answered create run. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  });
}

function filedTasks(): ReadonlyArray<ProjectTask> {
  return useProjectsStore.getState().projects[0].tasks;
}

beforeEach(() => {
  setUpComposerWorld();
  useProjectsStore.setState({ projects: [projectFixture({})] });
});

afterEach(tearDownComposerWorld);

describe("a new task sent from a draft that is for a project", () => {
  it("is filed once created, under its id and the prompt's first line", async () => {
    const answer = Promise.withResolvers<unknown>();
    computer.onCreate(() => answer.promise);
    projectDraft();

    await send();
    const epicId = await sent(1);
    expect(filedTasks()).toEqual([]);
    await act(async () => {
      answer.resolve({ roomInfo: null });
      await answer.promise;
    });
    await settle();

    expect(filedTasks()).toEqual([
      expect.objectContaining({ taskId: epicId, title: "x".repeat(120) }),
    ]);
  });

  it.each([
    {
      outcome: "refused",
      answer: () => Promise.resolve({ refusal: { message: "not now" } }),
    },
    {
      outcome: "rejected",
      answer: () => Promise.reject(new Error("no space left on device")),
    },
  ])("is not filed when the create is $outcome", async ({ answer }) => {
    computer.onCreate(answer);
    projectDraft();

    await send();
    await sent(1);
    await settle();

    expect(filedTasks()).toEqual([]);
  });

  it("is filed when the create's answer is lost and the task turns out to exist", async () => {
    computer.answerPoll("exists");
    computer.onCreate(() =>
      Promise.reject(
        new HostTransportFailureError({
          code: "RPC_ERROR",
          message: "connection closed before reply",
          requestId: "lost-create",
          method: "epic.create",
          fatalDetails: null,
        }),
      ),
    );
    projectDraft();

    await send();
    const epicId = await sent(1);

    await waitFor(() => {
      expect(filedTasks()).toEqual([
        expect.objectContaining({ taskId: epicId }),
      ]);
    });
  });

  it("is filed with no title when a terminal agent starts it", async () => {
    const draftId = nextDraftId();
    renderStartPage(draftId, null);
    act(() => {
      setLandingDraftProject(draftId, "project-a");
    });

    startTerminalAgent();
    const epicId = await sent(1);

    await waitFor(() => {
      expect(filedTasks()).toEqual([
        expect.objectContaining({ taskId: epicId, title: "" }),
      ]);
    });
    expect(createTerminalAgent).toHaveBeenCalledTimes(1);
  });

  it("is not filed for a draft with no project", async () => {
    const draftId = nextDraftId();
    useLandingDraftStore.getState().createDraftWithId(draftId, null);
    renderStartPage(draftId, null);
    write(PROMPT);

    await send();
    await sent(1);
    await settle();

    expect(filedTasks()).toEqual([]);
  });
});
