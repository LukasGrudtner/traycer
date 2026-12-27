/**
 * Where a task works, as its Session summary and hover card say it; only the
 * computer's list of the task's folders is faked.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { WorktreeBindingSelectorRow } from "@traycer/protocol/host/worktree-schemas";
import { TaskWorkspaceSummary } from "../task-workspace-summary";

const host = vi.hoisted(() => ({
  rows: undefined as ReadonlyArray<unknown> | undefined,
  askedFor: null as { epicId: string; hostId: string | null } | null,
  /** The computer of each of the task's agents this window knows. */
  agentHostIds: [] as ReadonlyArray<string>,
}));

vi.mock("@/lib/epic-selectors", () => ({
  useRegisteredEpicLiveAgentIds: () =>
    new Set(host.agentHostIds.map((_, index) => `agent-${index}`)),
  useRegisteredEpicLiveAgents: () =>
    host.agentHostIds.map((hostId) => ({ hostId })),
}));

vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: (hostId: string | null) => ({ hostId }),
}));
vi.mock("@/hooks/worktree/use-worktree-list-bindings-for-epic-query", () => ({
  useWorktreeListBindingsForEpicForClient: (args: {
    readonly client: { readonly hostId: string | null };
    readonly epicId: string;
  }) => {
    host.askedFor = { epicId: args.epicId, hostId: args.client.hostId };
    return {
      data: host.rows === undefined ? undefined : { rows: host.rows },
    };
  },
}));

function row(
  overrides: Partial<WorktreeBindingSelectorRow>,
): WorktreeBindingSelectorRow {
  return {
    hostId: "host-a",
    runningDir: "/trees/app-brave-otter",
    workspacePath: "/work/app",
    worktreePath: "/trees/app-brave-otter",
    mode: "worktree",
    isGitRepo: true,
    repoIdentifier: null,
    branch: "traycer/brave-otter",
    isPrimary: true,
    isImported: false,
    setupState: "not_required",
    disabledReason: null,
    sources: [],
    ...overrides,
  };
}

function shown(): ReadonlyArray<string> {
  return screen
    .queryAllByRole("term")
    .map(
      (term) =>
        `${term.textContent}: ${term.nextElementSibling?.textContent ?? ""}`,
    );
}

function renderSummary(rows: ReadonlyArray<WorktreeBindingSelectorRow>): void {
  host.rows = rows;
  render(<TaskWorkspaceSummary epicId="task-1" hostId="host-a" />);
}

afterEach(() => {
  cleanup();
  host.rows = undefined;
  host.askedFor = null;
  host.agentHostIds = [];
});

describe("where a task works", () => {
  it("names the folder, the worktree and the branch, from the task's computer", () => {
    renderSummary([row({})]);

    expect(shown()).toEqual([
      "Folder: app",
      "Worktree: app-brave-otter",
      "Branch: traycer/brave-otter",
    ]);
    expect(host.askedFor).toEqual({ epicId: "task-1", hostId: "host-a" });
  });

  it("asks the computer the task's agents run on", () => {
    host.agentHostIds = ["host-b", "host-b"];
    renderSummary([row({ hostId: "host-b" })]);

    expect(host.askedFor).toEqual({ epicId: "task-1", hostId: "host-b" });
    expect(screen.getAllByTestId("task-workspace-summary")).toHaveLength(1);
  });

  it("names only the folder until the computer says how it is worked in", () => {
    renderSummary([
      row({
        mode: "local",
        runningDir: "/work/app",
        worktreePath: null,
        branch: null,
      }),
    ]);

    expect(shown()).toEqual(["Folder: app"]);
  });

  it("says a repository folder worked in directly is the local checkout", () => {
    renderSummary([
      row({
        mode: "local",
        runningDir: "/work/app",
        worktreePath: null,
        branch: "main",
      }),
    ]);

    expect(shown()).toEqual([
      "Folder: app",
      "Worktree: Local checkout",
      "Branch: main",
    ]);
  });

  it("names a folder that is not a repository alone", () => {
    renderSummary([
      row({
        mode: "local",
        runningDir: "/work/notes",
        workspacePath: "/work/notes",
        worktreePath: null,
        isGitRepo: false,
        branch: null,
      }),
    ]);

    expect(shown()).toEqual(["Folder: notes"]);
  });

  it("names each directory once, the main one first", () => {
    const second = row({
      runningDir: "/trees/site-calm-fox",
      workspacePath: "/work/site",
      worktreePath: "/trees/site-calm-fox",
      branch: "traycer/calm-fox",
      isPrimary: false,
    });
    renderSummary([second, row({}), row({})]);

    expect(shown().filter((line) => line.startsWith("Folder"))).toEqual([
      "Folder: app",
      "Folder: site",
    ]);
  });

  it.each([
    { known: "nothing yet", rows: undefined },
    { known: "no folder", rows: [] },
  ])("shows nothing while the computer lists $known", ({ rows }) => {
    host.rows = rows;
    const { container } = render(
      <TaskWorkspaceSummary epicId="task-1" hostId="host-a" />,
    );

    expect(container.textContent).toBe("");
  });
});
