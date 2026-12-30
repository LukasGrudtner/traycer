import { expect, it, vi } from "vitest";
import {
  DesktopStateTestBridge,
  DesktopStateTestMain,
} from "@/lib/persist/__tests__/desktop-state-test-bridge";
import { persistKey, STORE_KEYS } from "@/lib/persist/keys";
import { DEFAULT_ARRANGEMENT } from "@/lib/layout/layout-arrangement";

const layoutKey = persistKey(STORE_KEYS.layout);
const stripKey = persistKey(STORE_KEYS.sideTabStrip);

async function openWindow(bridge: DesktopStateTestBridge) {
  vi.resetModules();
  const preferences = await import("@/lib/persist/preference-storage");
  await preferences.openDesktopPreferences(bridge);
  const layout = await import("@/stores/layout/layout-store");
  const strip = await import("@/stores/layout/side-tab-strip-store");
  return { layout, strip };
}

it("keeps the 1.5 By project choice once the desktop migrates the layout record", async () => {
  const main = await DesktopStateTestMain.create();
  try {
    localStorage.setItem(
      layoutKey,
      JSON.stringify({
        version: 7,
        state: {
          basePreset: "default",
          overrides: {},
          arrangement: { ...DEFAULT_ARRANGEMENT, sideStripView: "project" },
        },
      }),
    );
    localStorage.setItem(
      stripKey,
      JSON.stringify({ version: 1, state: { widthPx: 280 } }),
    );
    const first = await openWindow(main.bridge);
    expect(first.strip.useSideTabStripStore.getState().groupBy).toBe("project");

    const { arrangement } = first.layout.getLayoutSnapshot();
    first.layout.useLayoutStore.getState().setArrangement({
      ...arrangement,
      sidebarSide: arrangement.sidebarSide === "left" ? "right" : "left",
    });
    await main.flush();
    localStorage.clear();

    const service = await main.reopen();
    const snapshot = await service.open({
      requestId: "read-records-from-disk",
      importReport: { kind: "complete", values: {} },
    });
    // The layout record no longer says it, so only the strip's own can.
    expect(snapshot.records[layoutKey]?.value).toMatchObject({ version: 11 });
    expect(snapshot.records[layoutKey]?.value).not.toHaveProperty(
      "state.arrangement.sideStripView",
    );
    const fresh = await openWindow(
      new DesktopStateTestBridge(service, main.admissions, "reopened", false),
    );
    expect(fresh.strip.useSideTabStripStore.getState().groupBy).toBe("project");
  } finally {
    localStorage.clear();
    await main.close();
  }
});
