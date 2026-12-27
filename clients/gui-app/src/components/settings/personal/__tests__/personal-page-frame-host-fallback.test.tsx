/**
 * Personal on a window host that serves no environments (a production host
 * release under a development build). Personal is read from the cloud through
 * `environment.list`; where nothing serves that method the read can never
 * answer, so the page shows the window host's own values, editable, as the
 * build without environments does.
 */
const scopeOverrides = vi.hoisted((): { current: Record<string, unknown> } => ({
  current: {},
}));
vi.mock("@/components/settings/host-scope/use-host-scope", async () => {
  const { hostScopeFixture } =
    await import("@/components/settings/host-scope/host-scope-fixture");
  const useHostScope = () => hostScopeFixture(scopeOverrides.current);
  return { useHostScope, usePersonalHostScope: useHostScope };
});
vi.mock("@/components/settings/personal/page-chip", () => ({
  PageChip: () => null,
}));
// The cloud arm needs the whole host runtime; here only WHETHER it was taken
// is in question, so it draws a marker in place of the page.
vi.mock(
  "@/components/settings/environment/configuration-source-boundary",
  () => ({
    ConfigurationSourceBoundary: () => <div data-testid="cloud-source" />,
  }),
);

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  recordNegotiatedHostMethods,
  resetNegotiatedManifests,
} from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import { hostScopeOptionFixture } from "@/components/settings/host-scope/host-scope-fixture";
import { PersonalPageFrame } from "@/components/settings/personal/personal-page-frame";
import { SettingsPanelShell } from "@/components/settings/settings-panel-shell";
import { buildEnvironmentClient } from "@/lib/environment/__tests__/environment-test-support";
import type { SettingsSectionId } from "@/lib/settings-sections";
import { useSettingsEnvironmentPickStore } from "@/stores/settings/settings-environment-pick-store";

const HOST_ID = "host-a";
const HOST_NAME = "dev-box";

afterEach(() => {
  cleanup();
  resetNegotiatedManifests();
  scopeOverrides.current = {};
  useSettingsEnvironmentPickStore.setState({ pick: null });
});

function renderPersonalPage(options: {
  readonly section: SettingsSectionId;
  /** `null` records nothing: no handshake has completed yet. */
  readonly methods: readonly string[] | null;
}): void {
  const { client } = buildEnvironmentClient({ hostId: HOST_ID, handlers: {} });
  if (options.methods !== null) {
    recordNegotiatedHostMethods(HOST_ID, options.methods);
  }
  useSettingsEnvironmentPickStore.setState({ pick: { kind: "personal" } });
  scopeOverrides.current = {
    host: hostScopeOptionFixture({ hostId: HOST_ID, name: HOST_NAME }),
    hostId: HOST_ID,
    hostLabel: HOST_NAME,
    status: "ready",
    client,
  };
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      <PersonalPageFrame section={options.section}>
        <SettingsPanelShell title="Agents" description="The selection guide.">
          <button type="button">Edit the page</button>
        </SettingsPanelShell>
      </PersonalPageFrame>
    </QueryClientProvider>,
  );
}

describe("<PersonalPageFrame /> on Personal, where nothing serves environments", () => {
  it.each(["agents", "providers", "permissions", "fallback", "shell"] as const)(
    "shows the window host's own %s page, editable",
    (section) => {
      renderPersonalPage({ section, methods: ["host.status"] });
      const edit = screen.getByRole("button", { name: "Edit the page" });
      expect(edit.closest("[inert]")).toBeNull();
      expect(screen.queryByTestId("cloud-source")).toBeNull();
      expect(screen.queryByTestId("personal-page-status")).toBeNull();
    },
  );

  it("keeps the cloud for a page no host has of its own", () => {
    renderPersonalPage({ section: "secrets", methods: ["host.status"] });
    expect(screen.getByTestId("cloud-source")).toBeTruthy();
  });

  it("reads the cloud when the host is too old to run Personal but lists environments", () => {
    renderPersonalPage({
      section: "agents",
      methods: ["host.status", "environment.list"],
    });
    expect(screen.getByTestId("cloud-source")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit the page" })).toBeNull();
  });

  it("waits for the handshake before choosing, then shows the host's page", () => {
    renderPersonalPage({ section: "agents", methods: null });
    expect(screen.getByTestId("personal-source-loading")).toBeTruthy();
    act(() => recordNegotiatedHostMethods(HOST_ID, ["host.status"]));
    expect(screen.getByRole("button", { name: "Edit the page" })).toBeTruthy();
  });
});
