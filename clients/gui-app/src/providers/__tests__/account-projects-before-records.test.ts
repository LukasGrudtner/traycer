import { basename } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nodeDesktopStateFs } from "../../../../desktop/src/electron-main/desktop-state/desktop-state-service";
import {
  DesktopStateTestAuthSession,
  DesktopStateTestMain,
  freshAccountRecords,
} from "@/lib/persist/__tests__/desktop-state-test-bridge";
import {
  accountPreferenceRecordsHeld,
  bindAccountPreferences,
  installedAccountPreferences,
  openDesktopPreferences,
  subscribeAccountPreferences,
} from "@/lib/persist/preference-storage";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { NOTHING_PICKED } from "@/lib/projects/landing-project-binding";
import { parseProjectsState, type Project } from "@/lib/projects/project-model";
import { startAccountPreferenceEdge } from "@/providers/account-preference-edge";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  resetLandingDraftsForTests,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import {
  fileHeldProjectTask,
  holdProjectFiling,
  useLandingProjectStore,
} from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

// Desktop: the window is signed in before main has answered with the account's
// records, so its projects list is empty without being the account's list.

const ACCOUNT = "alice";
const EMAIL = "alice@example.com";
const PROJECTS_KEY = "traycer-gui-app:projects";

/** Five stored projects, spelled so that each is also a preference record. */
const SEEDED = [1, 2, 3, 4, 5].map((index) => ({
  ...projectFixture({ id: `project-${index}`, name: `Project ${index}` }),
  folders: [],
  notes: [],
  tasks: [],
  defaults: null,
  mainChat: null,
}));

interface PendingWindow {
  /** Lets the account load reach main, and resolves once it installs. */
  readonly installRecords: () => Promise<void>;
}

describe("projects before the account's records are installed", () => {
  let main: DesktopStateTestMain;
  let stopEdge: (() => void) | null = null;
  let writes: Promise<unknown>[] = [];

  beforeEach(async () => {
    resetLandingDraftsForTests();
    writes = [];
    main = await DesktopStateTestMain.create();
    await main.writeRecord(ACCOUNT, PROJECTS_KEY, {
      version: 1,
      state: { projects: SEEDED },
    });
  });

  afterEach(async () => {
    stopEdge?.();
    stopEdge = null;
    bindAccountPreferences(null);
    useProjectsStore.setState(useProjectsStore.getInitialState(), true);
    useLandingProjectStore.setState(
      useLandingProjectStore.getInitialState(),
      true,
    );
    useAuthStore.setState(useAuthStore.getInitialState());
    resetLandingDraftsForTests();
    await main.close();
  });

  /** Keeps every write the window sends, for `storedProjects` to await. */
  function trackWrites(): void {
    const setItem = main.bridge.setItem.bind(main.bridge);
    main.bridge.setItem = (request) => {
      const reply = setItem(request);
      writes.push(reply);
      return reply;
    };
  }

  /** Signs the window and main in, and binds the account stores. */
  async function signIn(): Promise<void> {
    main.setSignedIn(ACCOUNT, EMAIL);
    useAuthStore.setState({
      status: "signed-in",
      profile: { userId: ACCOUNT, userName: "Alice", email: EMAIL },
    });
    await openDesktopPreferences(main.bridge);
    stopEdge = startAccountPreferenceEdge({ onLaterEdge: () => undefined });
  }

  /**
   * Resolves at the next install of the account's records that is `held` or
   * not; `null` takes either.
   */
  function nextInstall(held: boolean | null): Promise<void> {
    const installed = Promise.withResolvers<void>();
    const stop = subscribeAccountPreferences(() => {
      if (
        installedAccountPreferences() !== ACCOUNT ||
        (held !== null && accountPreferenceRecordsHeld() !== held)
      ) {
        return;
      }
      stop();
      installed.resolve();
    });
    return installed.promise;
  }

  /** Signs in and stops at the account load, which main has not been asked. */
  async function openWithLoadPending(): Promise<PendingWindow> {
    const requested = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const loadAccount = main.bridge.loadAccount.bind(main.bridge);
    main.bridge.loadAccount = (request) => {
      requested.resolve();
      return gate.promise.then(() => loadAccount(request));
    };
    trackWrites();
    await signIn();
    // The window asks only once it holds the account's admission, which is
    // what makes a write from here on one it holds and later replays.
    await requested.promise;
    expect(installedAccountPreferences()).toBeNull();

    return {
      installRecords: async () => {
        const installed = nextInstall(false);
        gate.resolve();
        await installed;
      },
    };
  }

  /** What main holds on disk once every write the window sent has landed. */
  async function storedProjects(): Promise<readonly Project[]> {
    await Promise.all(writes);
    await main.flush();
    const loaded = await freshAccountRecords(main, ACCOUNT);
    return parseProjectsState(loaded?.records[PROJECTS_KEY]?.value?.state)
      .projects;
  }

  it("refuses a change made over the empty list, so the stored projects survive the load", async () => {
    const pending = await openWithLoadPending();
    expect(useProjectsStore.getState().projects).toEqual([]);

    useProjectsStore.getState().createProject({
      projectId: "too-early",
      name: "Typed too early",
      color: "#112233",
      description: "",
      now: 2,
    });
    expect(useProjectsStore.getState().projects).toEqual([]);

    await pending.installRecords();

    expect(useProjectsStore.getState().projects).toEqual(SEEDED);
    expect(await storedProjects()).toEqual(SEEDED);
  });

  it("files a task created before the load once the project arrives, leaving the others", async () => {
    const pending = await openWithLoadPending();
    useLandingDraftStore.getState().setDraftProjectBinding("draft-1", {
      projectId: "project-3",
      includeContext: true,
      context: null,
      applied: null,
      picked: NOTHING_PICKED,
    });

    holdProjectFiling("draft-1", "epic-1", "Fix the login page\nand more");
    fileHeldProjectTask("epic-1");
    expect(useProjectsStore.getState().projects).toEqual([]);

    await pending.installRecords();

    const [first, second, third, fourth, fifth] = SEEDED;
    const stored = await storedProjects();
    expect(stored.map((project) => project.id)).toEqual(
      SEEDED.map((project) => project.id),
    );
    expect(stored.filter((project) => project.id !== third.id)).toEqual([
      first,
      second,
      fourth,
      fifth,
    ]);
    expect(stored[2].tasks.map(({ taskId, title }) => [taskId, title])).toEqual(
      [["epic-1", "Fix the login page"]],
    );
    expect(useProjectsStore.getState().projects).toEqual(stored);
  });

  it("refuses a change while main cannot read its ledger, then adds to the stored projects once it can", async () => {
    let ledgerReadable = false;
    await main.quit();
    main = await DesktopStateTestMain.createIn(
      main.directory,
      new DesktopStateTestAuthSession(),
      {
        ...nodeDesktopStateFs,
        async readFile(path) {
          if (!ledgerReadable && basename(path) === "import.json") {
            throw Object.assign(new Error("ledger unreadable"), {
              code: "EIO",
            });
          }
          return nodeDesktopStateFs.readFile(path);
        },
      },
    );
    trackWrites();
    const held = nextInstall(true);
    await signIn();
    await held;

    const create = (id: string): void => {
      useProjectsStore.getState().createProject({
        projectId: id,
        name: id,
        color: "#112233",
        description: "",
        now: 2,
      });
    };
    create("while-held");
    expect(useProjectsStore.getState().projects).toEqual([]);

    ledgerReadable = true;
    await main.flush();
    const reloaded = nextInstall(false);
    // What main's IPC layer does when its ledger recovers.
    main.admissions.renewAccountView();
    await reloaded;
    expect(useProjectsStore.getState().projects).toEqual(SEEDED);

    create("after-recovery");

    const stored = await storedProjects();
    expect(stored.map((project) => project.id)).toEqual([
      ...SEEDED.map((project) => project.id),
      "after-recovery",
    ]);
    expect(useProjectsStore.getState().projects).toEqual(stored);
  });

  it("refuses changes while main has not read the projects file, then reloads and adds to the stored projects", async () => {
    let unread = true;
    await main.quit();
    main = await DesktopStateTestMain.createIn(
      main.directory,
      new DesktopStateTestAuthSession(),
      {
        ...nodeDesktopStateFs,
        async readFile(path) {
          const file = basename(path);
          if (
            unread &&
            file.startsWith("projects.") &&
            file.endsWith(".json")
          ) {
            unread = false;
            throw Object.assign(new Error("projects unreadable"), {
              code: "EIO",
            });
          }
          return nodeDesktopStateFs.readFile(path);
        },
      },
    );
    trackWrites();
    const first = nextInstall(null);
    await signIn();
    await first;
    expect(accountPreferenceRecordsHeld()).toBe(true);

    const create = (id: string): void => {
      useProjectsStore.getState().createProject({
        projectId: id,
        name: id,
        color: "#112233",
        description: "",
        now: 2,
      });
    };
    create("while-unread");
    expect(useProjectsStore.getState().projects).toEqual([]);

    // Past the renderer's gate, as a window that did not know would write.
    const reply = await main.bridge.setItem({
      requestId: "write-while-unread",
      id: { key: PROJECTS_KEY, accountId: ACCOUNT },
      admissionId: main.admissions.current().admissionId,
      edit: {
        version: 1,
        fields: [{ kind: "set", path: ["projects"], value: [] }],
      },
    });
    expect(reply.outcome).toBe("refused");

    // As main's IPC layer wires it.
    const renew = vi.fn(() => {
      main.admissions.renewAccountView();
    });
    main.service.onAccountFence(renew);
    const reloaded = nextInstall(false);
    // The test clock runs no retry of its own: a flush reads the file again.
    await main.flush();
    expect(renew).toHaveBeenCalled();
    await reloaded;
    expect(useProjectsStore.getState().projects).toEqual(SEEDED);

    create("after-read");

    const stored = await storedProjects();
    expect(stored.map((project) => project.id)).toEqual([
      ...SEEDED.map((project) => project.id),
      "after-read",
    ]);
  });
});
