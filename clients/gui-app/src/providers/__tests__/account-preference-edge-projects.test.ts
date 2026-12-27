import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HISTORY_SEARCH } from "@/lib/history-search";
import { historySearchKey, projectsKey } from "@/lib/persist";
import { bindAccountPreferences } from "@/lib/persist/preference-storage";
import {
  releaseRetiredAccountLocally,
  startAccountPreferenceEdge,
} from "@/providers/account-preference-edge";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useHistorySearchStore } from "@/stores/home/history-search-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

// The web and the phone: no main process, so the edge alone decides which
// Local Storage buckets a sign-out deletes.

const ALICE = "alice";
const BOB = "bob";

function signIn(userId: string): void {
  useAuthStore.setState({
    status: "signed-in",
    profile: {
      userId,
      userName: userId,
      email: `${userId}@example.com`,
    },
    namedRetirementAccountId: null,
  });
}

function createProject(name: string): void {
  useProjectsStore.getState().createProject({
    projectId: name,
    name,
    color: "#112233",
    description: "",
    now: 1,
  });
}

function projectNames(): readonly string[] {
  return useProjectsStore.getState().projects.map((project) => project.name);
}

/** Signs Alice in with a project and one record a sign-out deletes. */
function startWithAlice(): () => void {
  const stop = startAccountPreferenceEdge({ onLaterEdge: () => undefined });
  signIn(ALICE);
  createProject("Mine");
  useHistorySearchStore.setState({
    search: { ...DEFAULT_HISTORY_SEARCH, query: "alice" },
  });
  expect(window.localStorage.getItem(historySearchKey(ALICE))).not.toBeNull();
  return stop;
}

describe("projects across a sign-out without a main process", () => {
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
    bindAccountPreferences(null);
    useAuthStore.setState(useAuthStore.getInitialState());
    window.localStorage.clear();
  });

  it("keeps them for that account alone", async () => {
    stop = startWithAlice();

    useAuthStore.getState().setSignedOut();

    await vi.waitFor(() =>
      expect(window.localStorage.getItem(historySearchKey(ALICE))).toBeNull(),
    );
    expect(window.localStorage.getItem(projectsKey(ALICE))).toContain('"Mine"');
    expect(projectNames()).toEqual([]);
    signIn(BOB);
    expect(projectNames()).toEqual([]);
    useAuthStore.getState().setSignedOut();
    signIn(ALICE);
    expect(projectNames()).toEqual(["Mine"]);
  });

  it("leaves the store holding them when the account is retired while still signed in", async () => {
    stop = startWithAlice();

    releaseRetiredAccountLocally({ accountId: ALICE, legacyEmail: null });

    await vi.waitFor(() =>
      expect(window.localStorage.getItem(historySearchKey(ALICE))).toBeNull(),
    );
    // Asked before the next change, which would write them back.
    expect(window.localStorage.getItem(projectsKey(ALICE))).toContain('"Mine"');
    expect(projectNames()).toEqual(["Mine"]);
    createProject("Later");
    const stored = window.localStorage.getItem(projectsKey(ALICE));
    expect(stored).toContain('"Mine"');
    expect(stored).toContain('"Later"');
  });
});
