/**
 * A project task sent to a staged sandbox, through the real composer, send
 * action, pending send and draft store: what the send holds, and the draft a
 * refused create gives it back to.
 */
import {
  computer,
  creates,
  doc,
  draftSettings,
  lastUsed,
  nextDraftId,
  renderStartPage,
  send,
  setUpComposerWorld,
  tearDownComposerWorld,
  toolbar,
  USUAL,
  write,
} from "./project-composer-harness";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { browserTabId } from "@/lib/browser-tab-identity";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { withAddedBlocks } from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import { useSettingsStore } from "@/stores/settings/settings-store";
import type { Project } from "@/lib/projects/project-model";
import { useStagedSandboxStore } from "@/stores/composer/staged-sandbox-store";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
  type LandingDraftTab,
} from "@/stores/home/landing-draft-store";
import { composerSurfaceKey } from "@/stores/host/surface-host-selection-store";
import {
  leaveOutLandingDraftContext,
  setLandingDraftProject,
} from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { usePendingSandboxSendStore } from "@/stores/sandboxes/pending-sandbox-send-store";

const PROJECT = projectFixture({
  instructions: "Use pnpm.",
  defaults: {
    harnessId: "codex",
    model: "gpt-6-astra",
    reasoningEffort: "high",
    permissionMode: "full_access",
    worktreeByFolderKey: {},
  },
});

function blockOf(project: Project): string {
  const block = buildProjectContextBlock(project);
  if (block === null) throw new Error("expected a context block");
  return block;
}

function stageSandbox(): void {
  useStagedSandboxStore.getState().stage(composerSurfaceKey(browserTabId()), {
    kind: "new",
    configuration: { kind: "personal" },
    shape: {
      os: "linux",
      cpus: 2,
      memoryMb: 4096,
      diskMb: null,
      region: "us-east",
      idleMinutes: 30,
      destroyAfterRestingMinutes: null,
    },
    name: "",
    wakeString: null,
  });
}

/** A draft of the project, on its page, with its defaults applied. */
async function projectDraft(): Promise<string> {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  setLandingDraftProject(draftId, "project-a");
  renderStartPage(draftId, null);
  await waitFor(() => {
    expect(draftSettings(draftId)).toMatchObject({ model: "gpt-6-astra" });
  });
  await waitFor(() => {
    expect(toolbar().getState().selection.modelSlug).toBe("gpt-6-astra");
  });
  return draftId;
}

/** A draft of no project, on its page. */
async function plainDraft(): Promise<string> {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  renderStartPage(draftId, null);
  await waitFor(() => {
    expect(toolbar().getState().selection.modelSlug).toBe("sonnet-5.5");
  });
  return draftId;
}

/** Sends `message` to the staged sandbox; the create waits to be refused. */
async function sendStaged(message: JsonContent): Promise<() => Promise<void>> {
  let refuse: (error: Error) => void = () => undefined;
  const answer = new Promise<unknown>((_resolve, reject) => {
    refuse = reject;
  });
  computer.onCreate(() => answer);
  act(() => {
    stageSandbox();
  });
  write(message);
  await send();
  await waitFor(() => {
    expect(creates()).toHaveLength(1);
  });
  return async () => {
    await act(async () => {
      refuse(new Error("epic.create failed"));
      await answer.catch(() => undefined);
    });
    await waitFor(() => {
      expect(usePendingSandboxSendStore.getState().sends).toEqual({});
    });
  };
}

function pendingSend() {
  const sends = Object.values(usePendingSandboxSendStore.getState().sends);
  expect(sends).toHaveLength(1);
  return sends[0];
}

/** The draft a refused send's message is on: not the one it was sent from. */
function givenBack(sentFrom: string): LandingDraftTab {
  const returned = useLandingDraftStore
    .getState()
    .drafts.filter((draft) => draft.id !== sentFrom);
  expect(returned).toHaveLength(1);
  return returned[0];
}

function bindingOf(draftId: string) {
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId);
}

beforeEach(() => {
  setUpComposerWorld();
  usePendingSandboxSendStore.setState({ sends: {} });
  useStagedSandboxStore.setState({ bySurface: {} });
  useProjectsStore.setState({ projects: [PROJECT] });
});

afterEach(() => {
  tearDownComposerWorld();
  usePendingSandboxSendStore.setState({ sends: {} });
  useStagedSandboxStore.setState({ bySurface: {} });
});

describe("a project task sent to a staged sandbox", () => {
  it("is handed over with the context block, and given back as typed with its project", async () => {
    const draftId = await projectDraft();
    const binding = bindingOf(draftId);
    const typed = doc(["ship it"]);

    const refuse = await sendStaged(typed);

    expect(pendingSend().content).toEqual(
      withAddedBlocks(typed, [blockOf(PROJECT)]),
    );
    await refuse();

    const draft = givenBack(draftId);
    expect(draft.content).toEqual(typed);
    expect(bindingOf(draft.id)).toEqual(binding);
  });

  it.each([
    { where: "in a project", inProject: true },
    { where: "with no project", inProject: false },
  ])(
    "carries the instruction block $where, and gives the message back without it",
    async ({ inProject }) => {
      useSettingsStore.setState({ suggestMarkingTasksDone: true });
      const draftId = inProject ? await projectDraft() : await plainDraft();
      const typed = doc(["ship it"]);

      const refuse = await sendStaged(typed);

      expect(pendingSend().content).toEqual(
        withAddedBlocks(typed, [
          inProject ? blockOf(PROJECT) : null,
          buildTaskInstructionsBlock(true),
        ]),
      );
      expect(pendingSend().text).toBe("ship it");
      await refuse();

      expect(givenBack(draftId).content).toEqual(typed);
    },
  );

  it("keeps a block the person pasted when the send added none", async () => {
    const draftId = await projectDraft();
    act(() => {
      leaveOutLandingDraftContext(draftId);
    });
    const pasted = withAddedBlocks(doc(["ship it"]), [blockOf(PROJECT)]);

    const refuse = await sendStaged(pasted);

    expect(pendingSend().content).toEqual(pasted);
    await refuse();

    expect(givenBack(draftId).content).toEqual(pasted);
  });

  it("counts none of the project's values as last used from the draft it is given back to", async () => {
    const sentFrom = await projectDraft();
    const refuse = await sendStaged(doc(["ship it"]));
    await refuse();
    const draft = givenBack(sentFrom);
    cleanup();

    renderStartPage(draft.id, null);
    await waitFor(() => {
      expect(toolbar().getState().selection.modelSlug).toBe("gpt-6-astra");
    });
    act(() => {
      toolbar().getState().setReasoning("low");
    });

    expect(lastUsed()).toEqual({ ...USUAL, reasoningEffort: "low" });
  });
});
