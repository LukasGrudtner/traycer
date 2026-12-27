/**
 * Saving a project's name in Settings renames its task label, through the real
 * page and projects store. Only the organization account is faked.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDialogHost } from "@/components/projects/project-dialog-host";
import {
  ACCOUNT_ID,
  createOrganizationAccount,
  customLabel,
  type OrganizationAccount,
} from "@/hooks/organization/__tests__/organization-account-fixture";
import { HostRuntimeTestProvider } from "@/lib/host/__tests__/host-runtime-test-provider";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => Promise.resolve(),
  useRouterState: (options: {
    readonly select: (state: {
      readonly location: { readonly pathname: string };
    }) => string;
  }) => options.select({ location: { pathname: "/" } }),
}));

vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "host-a",
}));

vi.mock("@/hooks/host/use-host-directory-list-query", () => ({
  useHostDirectoryList: () => ({ data: undefined }),
  useHostDirectoryListQuery: () => ({ data: undefined }),
}));

function account(): OrganizationAccount {
  return createOrganizationAccount({
    catalog: [customLabel("label-a", "Project A", ACCOUNT_ID)],
    taskLabels: {},
  });
}

function renderSettings(
  organization: OrganizationAccount,
  labelId: string | null,
): void {
  const project = projectFixture({ labelId });
  useProjectsStore.setState({ projects: [project] });
  useProjectSurfaceStore.getState().openProjectPage(project.id, "settings");
  render(
    <HostRuntimeTestProvider>
      <QueryClientProvider client={new QueryClient()}>
        <organization.Provider>
          <ProjectDialogHost />
        </organization.Provider>
      </QueryClientProvider>
    </HostRuntimeTestProvider>,
  );
}

/** The Settings tab of a project of that name and label. */
function open(
  organization: OrganizationAccount,
  name: string,
  labelId: string | null,
) {
  const project = projectFixture({ name, labelId });
  useProjectsStore.setState({ projects: [project] });
  useProjectSurfaceStore.getState().openProjectPage(project.id, "settings");
  render(
    <HostRuntimeTestProvider>
      <QueryClientProvider client={new QueryClient()}>
        <organization.Provider>
          <ProjectDialogHost />
        </organization.Provider>
      </QueryClientProvider>
    </HostRuntimeTestProvider>,
  );
  return userEvent.setup();
}

async function save(
  organization: OrganizationAccount,
  labelId: string | null,
  field: "Name" | "Description",
): Promise<void> {
  const user = open(organization, "Project A", labelId);
  await user.type(screen.getByRole("textbox", { name: field }), " two");
  await user.click(screen.getByRole("button", { name: "Save" }));
}

function reset(): void {
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({ page: null });
  window.localStorage.clear();
}

beforeEach(reset);
afterEach(() => {
  cleanup();
  reset();
});

describe("saving a project that has a task label", () => {
  it('keeps the label\'s name when the project is renamed to "Done"', async () => {
    const organization = account();
    const user = userEvent.setup();
    renderSettings(organization, "label-a");
    const name = screen.getByRole("textbox", { name: "Name" });

    await user.clear(name);
    await user.type(name, "Done");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(useProjectsStore.getState().projects[0].name).toBe("Done");
    expect(organization.state.sent).toEqual([]);
  });

  it("renames the label with the project, keeping its colour", async () => {
    const organization = account();

    await save(organization, "label-a", "Name");

    expect(organization.state.sent).toEqual([
      {
        kind: "catalog",
        command: {
          operation: "update",
          labelId: "label-a",
          name: "Project A two",
          color: "#112233",
        },
      },
    ]);
  });

  it.each([
    { name: "there is no label", labelId: null, field: "Name" as const },
    {
      name: "the label was deleted",
      labelId: "label-gone",
      field: "Name" as const,
    },
    {
      name: "neither name nor colour changed",
      labelId: "label-a",
      field: "Description" as const,
    },
  ])("sends nothing when $name", async ({ labelId, field }) => {
    const organization = account();

    await save(organization, labelId, field);

    expect(useProjectsStore.getState().projects[0].updatedAt).not.toBe(1);
    expect(organization.state.sent).toEqual([]);
  });
});

describe('a label called "Done"', () => {
  it.each([
    {
      name: "the project is renamed to Done",
      project: "Project A",
      label: "Project A",
      loaded: true,
      typed: "Done",
    },
    {
      name: "the label's current name is Done",
      project: "Project A",
      label: "Done",
      loaded: true,
      typed: "Project B",
    },
    {
      name: "the labels are not loaded and the project was called Done",
      project: "Done",
      label: "Done",
      loaded: false,
      typed: "Project B",
    },
  ])("is not touched when $name", async ({ project, label, loaded, typed }) => {
    const organization = createOrganizationAccount({
      catalog: [customLabel("label-a", label, ACCOUNT_ID)],
      taskLabels: {},
    });
    organization.state.loaded = loaded;
    const user = open(organization, project, "label-a");
    const field = screen.getByRole("textbox", { name: "Name" });
    await user.clear(field);
    await user.type(field, typed);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(useProjectsStore.getState().projects[0].name).toBe(typed);
    expect(organization.state.sent).toEqual([]);
  });

  it("is renamed from the old project name while labels are not loaded", async () => {
    const organization = account();
    organization.state.loaded = false;

    await save(organization, "label-a", "Name");

    expect(organization.state.sent).toHaveLength(1);
  });
});
