/**
 * The project context of a task started from a draft that is for a project:
 * the composer's chip and what the create request carries, through the real
 * composer, send actions and stores.
 */
import {
  creates,
  doc,
  HOST_ID,
  OTHER_HOST_ID,
  nextDraftId,
  pickProject,
  renderStartPage,
  send,
  sentContent,
  setUpComposerWorld,
  tearDownComposerWorld,
  valueAt,
  write,
} from "./project-composer-harness";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { withAddedBlocks } from "@/lib/composer/added-blocks";
import type { Project, ProjectFolder } from "@/lib/projects/project-model";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const PROJECT_A = projectFixture({ instructions: "Use pnpm." });
const PROJECT_B = projectFixture({
  id: "project-b",
  name: "Project B",
  instructions: "Use bun.",
});
const EMPTY_PROJECT = projectFixture({ id: "empty", name: "Empty" });

const CHIP = "project-context-chip";

function blockOf(project: Project): string {
  const block = buildProjectContextBlock(project);
  if (block === null) throw new Error("expected a context block");
  return block;
}

function projectDraft(projectId: string): string {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  setLandingDraftProject(draftId, projectId);
  renderStartPage(draftId, null);
  return draftId;
}

function bindingOf(draftId: string) {
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId);
}

/** Sends `message` and returns the document the create carried. */
async function sendMessage(message: JsonContent): Promise<unknown> {
  write(message);
  await send();
  await waitFor(() => {
    expect(creates()).toHaveLength(1);
  });
  return sentContent(creates()[0]);
}

beforeEach(() => {
  setUpComposerWorld();
  useProjectsStore.setState({
    projects: [PROJECT_A, PROJECT_B, EMPTY_PROJECT],
  });
});

afterEach(tearDownComposerWorld);

describe("the project context on a new task", () => {
  it("leads the first message, on the request and the waiting chat alike", async () => {
    projectDraft("project-a");
    const message = doc(["ship it"]);

    const sent = await sendMessage(message);

    expect(sent).toEqual(withAddedBlocks(message, [blockOf(PROJECT_A)]));
    expect(
      Object.values(useInitialChatHandoffStore.getState().handoffs).map(
        (handoff) => handoff.content,
      ),
    ).toEqual([sent]);
  });

  it("adds its block beside one the person pasted, which is sent as typed", async () => {
    projectDraft("project-a");
    const pasted = withAddedBlocks(doc(["ship it"]), [blockOf(PROJECT_B)]);

    expect(await sendMessage(pasted)).toEqual(
      withAddedBlocks(pasted, [blockOf(PROJECT_A)]),
    );
  });

  it("follows a message that opens with a command, which stays first", async () => {
    projectDraft("project-a");

    const sent = await sendMessage(doc(["/review the diff"]));

    expect(valueAt(sent, ["content", "0", "content", "0", "type"])).toBe(
      "slashCommand",
    );
    expect(valueAt(sent, ["content", "1", "content", "0", "text"])).toBe(
      "<project-context>",
    );
  });

  it("is previewed from its chip, and left out of the message once removed", async () => {
    projectDraft("project-a");

    await userEvent.click(
      screen.getByRole("button", { name: "Project context" }),
    );
    expect(screen.getByRole("dialog").textContent).toContain("Use pnpm.");
    await userEvent.keyboard("{Escape}");

    await userEvent.click(
      screen.getByRole("button", { name: "Leave out project context" }),
    );
    expect(screen.queryByTestId(CHIP)).toBeNull();

    const message = doc(["ship it"]);
    expect(await sendMessage(message)).toEqual(message);
  });

  it("comes back, as the other project's, when another project is picked", async () => {
    projectDraft("project-a");
    await userEvent.click(
      screen.getByRole("button", { name: "Leave out project context" }),
    );

    await pickProject("Project B");

    expect(screen.getByTestId(CHIP)).toBeDefined();
    const message = doc(["ship it"]);
    expect(await sendMessage(message)).toEqual(
      withAddedBlocks(message, [blockOf(PROJECT_B)]),
    );
  });

  it("is not there for a project with nothing to say, or with no project", async () => {
    projectDraft("empty");
    expect(screen.queryByTestId(CHIP)).toBeNull();

    await pickProject("Project A");
    expect(screen.getByTestId(CHIP)).toBeDefined();
    await pickProject("No project");
    expect(screen.queryByTestId(CHIP)).toBeNull();

    const message = doc(["ship it"]);
    expect(await sendMessage(message)).toEqual(message);
  });
});

describe("New project from the project chip", () => {
  it("asks for the create dialog bound to this draft", async () => {
    const draftId = nextDraftId();
    renderStartPage(draftId, null);
    await userEvent.click(screen.getByTestId("landing-project-chip"));

    await userEvent.click(
      await screen.findByRole("menuitem", { name: "New project…" }),
    );

    expect(useProjectSurfaceStore.getState().createDialog).toEqual({
      fileTaskId: null,
      fileTaskTitle: null,
      bindDraftId: draftId,
    });
  });
});

function folder(
  hostId: string,
  workspacePath: string,
  repo: string | null,
): ProjectFolder {
  return {
    hostId,
    workspacePath,
    name: workspacePath,
    repo: repo === null ? null : { owner: "acme", repo },
  };
}

/** A drawn draft holding `/work/web`, a checkout of `acme/web`, here. */
function draftWithFolder(): string {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  useLandingDraftStore.getState().addDraftResolvedFolders(draftId, [
    {
      hostId: HOST_ID,
      path: "/work/web",
      name: "web",
      repoIdentifier: { owner: "acme", repo: "web" },
    },
  ]);
  renderStartPage(draftId, null);
  return draftId;
}

const SAME_PATH = folder(HOST_ID, "/work/web", null);
const SAME_REPO = folder(OTHER_HOST_ID, "/srv/checkout", "web");
const PATH_ELSEWHERE = folder(OTHER_HOST_ID, "/work/web", null);

describe("the project suggestion", () => {
  it.each([
    { match: "the same computer and path", held: SAME_PATH },
    { match: "the same repository", held: SAME_REPO },
  ])(
    "names the one project with $match, and binds on a press",
    async ({ held }) => {
      useProjectsStore.setState({
        projects: [
          { ...PROJECT_A, folders: [held] },
          { ...PROJECT_B, folders: [PATH_ELSEWHERE] },
        ],
      });
      const draftId = draftWithFolder();
      const suggestion = screen.getByRole("button", {
        name: "Add to Project A?",
      });
      expect(bindingOf(draftId)).toBeNull();

      await userEvent.click(suggestion);

      expect(bindingOf(draftId)?.projectId).toBe("project-a");
      expect(screen.queryByRole("button", { name: /Add to/ })).toBeNull();
    },
  );

  it.each([
    {
      case: "two projects match",
      projects: [
        { ...PROJECT_A, folders: [SAME_PATH] },
        { ...PROJECT_B, folders: [SAME_REPO] },
      ],
    },
    {
      case: "the only path match is on another computer",
      projects: [{ ...PROJECT_A, folders: [PATH_ELSEWHERE] }],
    },
    {
      case: "the only match is archived",
      projects: [{ ...PROJECT_A, folders: [SAME_PATH], archived: true }],
    },
  ])("is not shown when $case", ({ projects }) => {
    useProjectsStore.setState({ projects });

    draftWithFolder();

    expect(screen.queryByRole("button", { name: /Add to/ })).toBeNull();
  });
});
