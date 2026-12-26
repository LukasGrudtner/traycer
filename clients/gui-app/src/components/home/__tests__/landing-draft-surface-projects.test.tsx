/**
 * Where the start page mounts its Projects row: above Current tasks on a
 * desktop-width window, whether or not the recent list is on, and not on a
 * phone-width one.
 */
// First, so its mocks are in place when the surface loads.
import "./landing-draft-surface-test-mocks";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LandingDraftSurface } from "@/components/home/landing-draft-surface";
import { useSettingsStore } from "@/stores/settings/settings-store";

const PHONE_WIDTH = 390;
const DESKTOP_WIDTH = 1280;

function setViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

afterEach(() => {
  cleanup();
  setViewportWidth(DESKTOP_WIDTH);
  useSettingsStore.setState({ showRecentHistory: true });
});

describe("LandingDraftSurface Projects row", () => {
  it("sits above Current tasks", () => {
    setViewportWidth(DESKTOP_WIDTH);
    render(<LandingDraftSurface />);

    const projects = screen.getByRole("region", { name: "Projects" });
    const tasks = screen.getByTestId("current-tasks-section");
    expect(
      projects.compareDocumentPosition(tasks) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it("stays with recent history off", () => {
    setViewportWidth(DESKTOP_WIDTH);
    useSettingsStore.setState({ showRecentHistory: false });
    render(<LandingDraftSurface />);

    expect(screen.queryByTestId("current-tasks-section")).toBeNull();
    expect(screen.getByRole("region", { name: "Projects" })).toBeTruthy();
  });

  it("is absent on a phone-width window", () => {
    setViewportWidth(PHONE_WIDTH);
    render(<LandingDraftSurface />);

    expect(screen.queryByRole("region", { name: "Projects" })).toBeNull();
  });
});
