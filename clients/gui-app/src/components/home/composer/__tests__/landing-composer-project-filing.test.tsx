/**
 * Filing the task of a draft that is for a project, through the real composer,
 * its real send actions and the real draft store; the create request is the
 * harness's.
 */
import { act, fireEvent, screen } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  HostRpcError,
  HostTransportFailureError,
} from "@traycer-clients/shared/host-transport/host-messenger";
import {
  editComposerContent,
  mountComposer,
  payloadAt,
  prepareComposerContent,
  sharedComposerMocks,
} from "./landing-composer-real-actions-harness";
import type { EpicExistenceVerdict } from "@/lib/epics/epic-existence-poll";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useAuthStore } from "@/stores/auth/auth-store";
import { draftRuntimeRegistry } from "@/stores/home/draft-runtime-registry";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import {
  setLandingDraftProject,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

/** What the poll after an unanswered create finds, when set. */
const lostAnswer = vi.hoisted(() => ({
  pollVerdict: null as EpicExistenceVerdict | null,
}));
vi.mock("@/lib/epics/epic-existence-poll", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/epics/epic-existence-poll")>();
  return {
    ...actual,
    pollEpicExistence: (
      input: Parameters<typeof actual.pollEpicExistence>[0],
    ) =>
      lostAnswer.pollVerdict === null
        ? actual.pollEpicExistence(input)
        : Promise.resolve(lostAnswer.pollVerdict),
  };
});

const { createEpic } = sharedComposerMocks();

/** A new id each test: a deleted draft's id is retired and is not drawn again. */
let draftCount = 0;

/** A first line of 130 characters after its indent, then a second line. */
const PROMPT: JsonContent = {
  type: "doc",
  content: [`   ${"x".repeat(130)}`, "second line"].map((text) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  })),
};

/** Sends a draft bound to the project and returns both ids. */
async function sendProjectDraft(
  answer: PromiseWithResolvers<unknown>,
): Promise<{ readonly draftId: string; readonly epicId: string }> {
  const draftId = `project-draft-${String(++draftCount)}`;
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  setLandingDraftProject(draftId, "project-a");
  mountComposer(draftId, null);
  await prepareComposerContent();
  editComposerContent(PROMPT);
  act(() => {
    draftRuntimeRegistry.flush(draftId);
  });
  vi.useFakeTimers();
  createEpic.mockImplementation(() => answer.promise);
  fireEvent.click(screen.getByRole("button", { name: "Submit landing" }));
  await settle();
  expect(createEpic).toHaveBeenCalledTimes(1);
  return { draftId, epicId: createdEpicId(0) };
}

function createdEpicId(call: number): string {
  const epicId = payloadAt(createEpic.mock.calls[call]?.[0], ["epic", "id"]);
  if (typeof epicId !== "string") throw new Error("expected a task id");
  return epicId;
}

/** Lets the send's timers and the promises they settle run. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

function filedTasks(): unknown {
  return useProjectsStore.getState().projects[0].tasks;
}

beforeEach(() => {
  lostAnswer.pollVerdict = null;
  useProjectsStore.setState({ projects: [projectFixture({})] });
  useLandingProjectStore.setState({ filingByEpicId: {} });
});

afterEach(() => {
  vi.useRealTimers();
  useProjectsStore.setState({ projects: [] });
  useLandingProjectStore.setState({ filingByEpicId: {} });
});

describe("a new task sent from a draft that is for a project", () => {
  it("is filed once created, under its id and the prompt's first line", async () => {
    const answer = Promise.withResolvers<unknown>();
    const { epicId } = await sendProjectDraft(answer);
    expect(filedTasks()).toEqual([]);

    answer.resolve({ roomInfo: null });
    await settle();

    expect(filedTasks()).toEqual([
      expect.objectContaining({ taskId: epicId, title: "x".repeat(120) }),
    ]);
  });

  it.each([
    {
      outcome: "refused",
      fail: (answer: PromiseWithResolvers<unknown>): void => {
        answer.resolve({ refusal: { message: "not now" } });
      },
    },
    {
      outcome: "failed",
      fail: (answer: PromiseWithResolvers<unknown>): void => {
        answer.reject(
          new HostRpcError({
            code: "E_HOST_STORAGE_FULL",
            message: "ENOSPC: no space left on device",
            requestId: "full-disk-create",
            method: "epic.create",
            fatalDetails: null,
          }),
        );
      },
    },
  ])("is not filed when the create is $outcome", async ({ fail }) => {
    const answer = Promise.withResolvers<unknown>();
    const { epicId } = await sendProjectDraft(answer);
    // The send held the filing, so only the outcome decides.
    expect(
      useLandingProjectStore.getState().filingByEpicId[epicId],
    ).toBeDefined();

    fail(answer);
    await settle();

    expect(filedTasks()).toEqual([]);
  });

  it("is filed when the create's answer is lost and the task turns out to exist", async () => {
    const answer = Promise.withResolvers<unknown>();
    const { epicId } = await sendProjectDraft(answer);
    lostAnswer.pollVerdict = "exists";

    answer.reject(
      new HostTransportFailureError({
        code: "RPC_ERROR",
        message: "connection closed before reply",
        requestId: "lost-create",
        method: "epic.create",
        fatalDetails: null,
      }),
    );
    await settle();

    expect(filedTasks()).toEqual([expect.objectContaining({ taskId: epicId })]);
  });

  it("is not filed by a resend the person took out of the project", async () => {
    const refused = Promise.withResolvers<unknown>();
    const { draftId, epicId } = await sendProjectDraft(refused);
    refused.resolve({ refusal: { message: "not now" } });
    await settle();

    act(() => {
      setLandingDraftProject(draftId, null);
    });
    createEpic.mockResolvedValue({ roomInfo: null });
    fireEvent.click(screen.getByRole("button", { name: "Submit landing" }));
    await settle();

    expect(createEpic).toHaveBeenCalledTimes(2);
    // The resend reuses the task id, so only dropping the held filing keeps it out.
    expect(createdEpicId(1)).toBe(epicId);
    expect(filedTasks()).toEqual([]);
  });

  it.each([
    { account: "the sending account", switches: false },
    { account: "another account", switches: true },
  ])(
    "is filed for a retired send answered under $account only if it is the sender's",
    async ({ switches }) => {
      const answer = Promise.withResolvers<unknown>();
      const { epicId } = await sendProjectDraft(answer);
      const signedIn = useAuthStore.getState();
      onTestFinished(() => {
        useAuthStore.setState({ profile: signedIn.profile });
      });

      act(() => {
        draftRuntimeRegistry.clearAll();
        if (switches) {
          useAuthStore.setState({
            profile: { userId: "other-user", userName: "other", email: "" },
          });
        }
      });
      answer.resolve({ roomInfo: null });
      await settle();

      expect(filedTasks()).toEqual(
        switches ? [] : [expect.objectContaining({ taskId: epicId })],
      );
    },
  );
});
