/** The By project view's folds, as they survive a reload of the store. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { persistKey, STORE_KEYS } from "@/lib/persist";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";

const KEY = persistKey(STORE_KEYS.sideTabStrip);

function folds() {
  const { foldedProjectIds, noProjectFolded, openIdleGroupKeys } =
    useSideTabStripStore.getState();
  return { foldedProjectIds, noProjectFolded, openIdleGroupKeys };
}

function reset(): void {
  useSideTabStripStore.setState({
    foldedProjectIds: [],
    noProjectFolded: false,
    openIdleGroupKeys: [],
  });
  window.localStorage.clear();
}

/** A restart: memory starts unfolded and reads `record` back. */
async function reload(record: string): Promise<void> {
  reset();
  window.localStorage.setItem(KEY, record);
  await useSideTabStripStore.persist.rehydrate();
}

beforeEach(reset);
afterEach(reset);

describe("the side tab strip's project folds", () => {
  it("survive a reload", async () => {
    useSideTabStripStore.getState().setProjectFolded("web", true);
    useSideTabStripStore.getState().setProjectFolded("api", true);
    useSideTabStripStore.getState().setProjectFolded("web", false);
    useSideTabStripStore.getState().setNoProjectFolded(true);
    useSideTabStripStore.getState().setIdleGroupOpen("project:web", true);
    useSideTabStripStore.getState().setIdleGroupOpen("no-project", true);
    useSideTabStripStore.getState().setIdleGroupOpen("project:web", false);

    await reload(window.localStorage.getItem(KEY) ?? "");

    expect(folds()).toEqual({
      foldedProjectIds: ["api"],
      noProjectFolded: true,
      openIdleGroupKeys: ["no-project"],
    });
  });

  it.each([
    { name: "a list with other values in it", stored: [1, "web", null, {}] },
    { name: "something that is not a list", stored: "web" },
  ])("keep only the ids out of $name", async ({ stored }) => {
    await reload(
      JSON.stringify({
        state: {
          foldedProjectIds: stored,
          noProjectFolded: "yes",
          openIdleGroupKeys: stored,
        },
        version: 1,
      }),
    );

    expect(folds()).toEqual({
      foldedProjectIds: Array.isArray(stored) ? ["web"] : [],
      noProjectFolded: false,
      openIdleGroupKeys: Array.isArray(stored) ? ["web"] : [],
    });
  });
});
