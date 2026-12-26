import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { projectsKey } from "@/lib/persist";
import { ProjectsPersistLifecycleBridge } from "@/providers/projects-persist-lifecycle-bridge";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

function signIn(userId: string): void {
  act(() => {
    useAuthStore.setState({
      status: "signed-in",
      profile: { userId, userName: userId, email: `${userId}@example.com` },
      contextMetadata: { userId, username: userId },
    });
  });
}

function signOut(): void {
  act(() => {
    useAuthStore.setState({
      status: "signed-out",
      profile: null,
      contextMetadata: null,
    });
  });
}

function create(projectId: string): void {
  act(() => {
    useProjectsStore.getState().createProject({
      projectId,
      name: projectId,
      color: "#112233",
      description: "",
      now: 1,
    });
  });
}

function shownIds(): readonly string[] {
  return useProjectsStore.getState().projects.map((project) => project.id);
}

function reset(): void {
  signOut();
  useProjectsStore.persist.setOptions({ name: projectsKey(null) });
  useProjectsStore.setState({ projects: [] });
  window.localStorage.clear();
}

describe("<ProjectsPersistLifecycleBridge />", () => {
  beforeEach(reset);

  afterEach(() => {
    cleanup();
    reset();
  });

  it("loads the projects of an account already signed in on mount", () => {
    signIn("alice");
    create("stored-project");
    window.localStorage.setItem(
      projectsKey("alice"),
      window.localStorage.getItem(projectsKey(null)) ?? "",
    );
    useProjectsStore.setState({ projects: [] });

    render(<ProjectsPersistLifecycleBridge />);

    expect(useProjectsStore.persist.getOptions().name).toBe(
      projectsKey("alice"),
    );
    expect(shownIds()).toEqual(["stored-project"]);
  });

  it("never shows one account another's projects", () => {
    render(<ProjectsPersistLifecycleBridge />);
    signIn("alice");
    create("alice-project");

    signIn("bob");

    expect(shownIds()).toEqual([]);
    create("bob-project");
    expect(window.localStorage.getItem(projectsKey("bob"))).not.toContain(
      "alice-project",
    );

    signIn("alice");
    expect(shownIds()).toEqual(["alice-project"]);
  });

  it("keeps every account's projects through sign-out", () => {
    render(<ProjectsPersistLifecycleBridge />);
    signIn("alice");
    create("alice-project");
    const stored = window.localStorage.getItem(projectsKey("alice"));

    signOut();

    expect(shownIds()).toEqual([]);
    expect(useProjectsStore.persist.getOptions().name).toBe(projectsKey(null));
    expect(window.localStorage.getItem(projectsKey("alice"))).toBe(stored);

    signIn("alice");
    expect(shownIds()).toEqual(["alice-project"]);
  });

  it("shows nothing of the last account when the next one's stored value is not JSON", () => {
    window.localStorage.setItem(projectsKey("bob"), "{not json");
    render(<ProjectsPersistLifecycleBridge />);
    signIn("alice");
    create("alice-project");

    signIn("bob");

    expect(useProjectsStore.persist.getOptions().name).toBe(projectsKey("bob"));
    expect(shownIds()).toEqual([]);
  });
});
