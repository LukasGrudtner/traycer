/**
 * Reads, from the computer itself, everything a done task's worktree is judged
 * on. A fact that cannot be read is recorded as unknown, or fails the whole
 * read; it is never taken as "nothing there".
 */
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { getNegotiatedHostMethodVersion } from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import type { WorktreeBusyHolder } from "@traycer/protocol/framework/worktree-busy-holders";
import type { TerminalScope } from "@traycer/protocol/host/terminal/unary-schemas";
import { workspaceSubscribeFileListServerFrameSchema } from "@traycer/protocol/host/workspace/subscribe";
import type { WorktreeHostEntryV16 } from "@traycer/protocol/host/worktree-schemas";
import type { HostRpcRegistry } from "@/lib/host";
import type { DurableStreamTransport } from "@/lib/host/durable-stream-transport";
import { withHostQueryErrorBoundary } from "@/lib/query/host-query-error-boundary";
import { hostQueryKeys } from "@/lib/query-keys";
import {
  doneWorktreeVerdict,
  listingVerdict,
  type DoneWorktreeFacts,
  type DoneWorktreeSubmodules,
  type DoneWorktreeTerminals,
  type DoneWorktreeVerdict,
} from "@/lib/worktree/done-worktree-verdict";

/** How long the host may take to establish a worktree's facts. */
const FACTS_ATTEMPTS = 5;
const FACTS_RETRY_MS = 2_000;
/** How long the host may take to list a worktree's own folder. */
const ROOT_LISTING_TIMEOUT_MS = 30_000;

export interface DoneWorktreeProofSource {
  readonly queryClient: QueryClient;
  readonly clientFor: (hostId: string) => HostClient<HostRpcRegistry> | null;
  readonly openStreamTransport: (hostId: string) => DurableStreamTransport;
}

export interface FoundWorktree {
  readonly hostId: string;
  readonly facts: DoneWorktreeFacts;
  readonly verdict: DoneWorktreeVerdict;
}

export interface WorktreeProof {
  readonly rows: readonly FoundWorktree[];
  /**
   * Asked about and left out of the answer: gone, or a folder the host could
   * not read. Either way nothing is done to it.
   */
  readonly missing: number;
}

/** A host read through the query cache, always asked again. */
export function readNow<Value>(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  queryFn: () => Promise<Value>,
): Promise<Value> {
  return queryClient.fetchQuery(
    queryOptions({ queryKey, queryFn, staleTime: 0, retry: false }),
  );
}

export function clientOf(
  source: DoneWorktreeProofSource,
  hostId: string,
): HostClient<HostRpcRegistry> {
  const client = source.clientFor(hostId);
  if (client === null) throw new Error("No client for this computer.");
  return client;
}

function negotiatedAtLeast(
  hostId: string,
  method: string,
  major: number,
  minor: number,
): boolean {
  const version = getNegotiatedHostMethodVersion(hostId, method);
  if (version === null) return false;
  return (
    version.major > major || (version.major === major && version.minor >= minor)
  );
}

/**
 * The listed worktrees. The host leaves one out when it is gone or its state
 * could not be read, and fails the request when that is all of them.
 */
async function readEntries(
  source: DoneWorktreeProofSource,
  hostId: string,
  paths: readonly string[],
): Promise<readonly WorktreeHostEntryV16[]> {
  // Selection mode, forced: the facts are derived from disk now.
  const listing = await readNow(
    source.queryClient,
    hostQueryKeys.doneWorktreeProof(hostId, JSON.stringify(paths)),
    () =>
      withHostQueryErrorBoundary("worktree.listAllForHost", () =>
        clientOf(source, hostId).request("worktree.listAllForHost", {
          includeActivity: true,
          activityPaths: [...paths],
          cursor: null,
          limit: null,
          forceRefresh: true,
        }),
      ),
  );
  return listing.worktrees.filter((entry) =>
    paths.includes(entry.worktreePath),
  );
}

interface ChangesRead {
  readonly files: readonly string[] | null;
  readonly filesFingerprint: string | null;
  readonly submodules: DoneWorktreeSubmodules;
}

const UNREAD_CHANGES: ChangesRead = {
  files: null,
  filesFingerprint: null,
  submodules: { kind: "unknown" },
};

interface RootListing {
  /** Lower-cased. */
  readonly names: ReadonlyArray<string>;
  readonly truncated: boolean;
}

/**
 * What is in a folder's root, `null` where the computer does not list it. The
 * first answer of the folder's live listing, closed once it has come.
 */
function readRootListing(
  source: DoneWorktreeProofSource,
  hostId: string,
  workspacePath: string,
): Promise<RootListing | null> {
  const transport = source.openStreamTransport(hostId);
  return new Promise((resolve) => {
    let settled = false;
    const session = transport.wsStreamClient.subscribe(
      "workspace.subscribeFileList",
      { workspacePath },
    );
    const timeout = setTimeout(() => settle(null), ROOT_LISTING_TIMEOUT_MS);
    function settle(listing: RootListing | null): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      session.close();
      transport.close();
      resolve(listing);
    }
    session.onServerFrame((envelope) => {
      const parsed =
        workspaceSubscribeFileListServerFrameSchema.safeParse(envelope);
      if (!parsed.success || parsed.data.kind === "pong") return;
      const frame = parsed.data;
      if (frame.kind === "pruned") {
        if (frame.directoryPaths.includes("")) settle(null);
        return;
      }
      if (frame.directoryPath !== "") return;
      settle({
        names: frame.entries.map((entry) => entry.name.toLowerCase()),
        truncated: frame.truncated,
      });
    });
    session.onStatusChange((status) => {
      if (status === "closed") settle(null);
    });
  });
}

/**
 * Whether the worktree has a `.gitmodules`, `null` where the folder could not
 * be read. `git submodule deinit` leaves only this file to show for unpushed
 * submodule commits.
 */
async function readDeclaresSubmodules(
  source: DoneWorktreeProofSource,
  hostId: string,
  worktreePath: string,
): Promise<boolean | null> {
  const listing = await readRootListing(source, hostId, worktreePath);
  // A worktree has `.git`: without it the folder was not read.
  if (listing === null || !listing.names.includes(".git")) return null;
  if (listing.names.includes(".gitmodules")) return true;
  return listing.truncated ? null : false;
}

/** The changed files and whether there are submodules, clean ones included. */
async function readChanges(
  source: DoneWorktreeProofSource,
  hostId: string,
  worktreePath: string,
): Promise<ChangesRead> {
  const read = (includeSubmodules: boolean) => {
    const params = {
      hostId,
      runningDir: worktreePath,
      ignoreWhitespace: false,
      includeSubmodules,
    };
    return readNow(
      source.queryClient,
      hostQueryKeys.doneWorktreeProof(hostId, JSON.stringify(params)),
      () =>
        withHostQueryErrorBoundary("git.listChangedFiles", () =>
          clientOf(source, hostId).request("git.listChangedFiles", params),
        ),
    );
  };
  try {
    const [nested, plain, declared] = await Promise.all([
      read(true),
      read(false),
      readDeclaresSubmodules(source, hostId, worktreePath),
    ]);
    // Both lists: a host that failed to read the status for one answers it
    // with no files.
    const files = [
      ...new Set([...nested.files, ...plain.files].map((file) => file.path)),
    ].sort();
    const paths = [
      ...new Set([
        ...nested.submodules.map((submodule) => submodule.parentPath),
        ...nested.files.flatMap((file) =>
          file.gitlink === null ? [] : [file.path],
        ),
      ]),
    ].sort();
    const known = { files, filesFingerprint: nested.fingerprint };
    if (paths.length > 0 || declared === true) {
      return { ...known, submodules: { kind: "present", paths } };
    }
    // An older host never looks into submodules. A current one that could not
    // read the status reports none, with the same digest for both requests.
    const looked =
      negotiatedAtLeast(hostId, "git.listChangedFiles", 1, 1) &&
      nested.fingerprint !== plain.fingerprint;
    return {
      ...known,
      submodules: {
        kind: looked && declared === false ? "none" : "unknown",
      },
    };
  } catch {
    return UNREAD_CHANGES;
  }
}

async function readHolders(
  source: DoneWorktreeProofSource,
  hostId: string,
  entry: WorktreeHostEntryV16,
): Promise<readonly WorktreeBusyHolder[] | null> {
  if (!entry.inUse) return [];
  const params = { worktreePath: entry.worktreePath, owner: null };
  try {
    const response = await readNow(
      source.queryClient,
      hostQueryKeys.doneWorktreeProof(hostId, JSON.stringify(params)),
      () =>
        withHostQueryErrorBoundary("worktree.listHolders", () =>
          clientOf(source, hostId).request("worktree.listHolders", params),
        ),
    );
    return response.holders;
  } catch {
    return null;
  }
}

/** A terminal session as far as this judgement reads it. */
interface TerminalSeen {
  readonly sessionId: string;
  readonly folder: string;
  /** `null` when idle, absent where the host cannot say. */
  readonly activeProcessName: string | null | undefined;
}

/**
 * Every running terminal the host can be asked about: the task's own and the
 * ones outside any task. `null` where they cannot be read, or where the host
 * does not report where a shell is now.
 */
async function readTerminalSessions(
  source: DoneWorktreeProofSource,
  hostId: string,
  taskId: string,
): Promise<readonly TerminalSeen[] | null> {
  const scopes: TerminalScope[] = [
    { kind: "epic", epicId: taskId },
    { kind: "independent" },
  ];
  try {
    const lists = await Promise.all(
      scopes.map((scope) =>
        readNow(
          source.queryClient,
          hostQueryKeys.doneWorktreeProof(hostId, JSON.stringify(scope)),
          () =>
            withHostQueryErrorBoundary("terminal.list", () =>
              clientOf(source, hostId).request("terminal.list", { scope }),
            ),
        ),
      ),
    );
    // Asked above, so the handshake with this host has happened.
    if (!negotiatedAtLeast(hostId, "terminal.list", 2, 2)) return null;
    return lists.flatMap((list) =>
      list.sessions.flatMap((session) =>
        session.status === "running"
          ? [
              {
                sessionId: session.sessionId,
                folder: session.currentCwd || session.cwd,
                activeProcessName: session.activeProcessName,
              },
            ]
          : [],
      ),
    );
  } catch {
    return null;
  }
}

const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\)/i;

/** Windows ignores case, and either separator names the same folder there. */
function isInside(folder: string, worktreePath: string): boolean {
  const windows = WINDOWS_PATH.test(worktreePath);
  const comparable = (path: string) =>
    windows ? path.replaceAll("\\", "/").toLowerCase() : path;
  const inner = comparable(folder);
  const outer = comparable(worktreePath);
  return inner === outer || inner.startsWith(`${outer}/`);
}

function terminalsInside(
  sessions: readonly TerminalSeen[] | null,
  worktreePath: string,
): DoneWorktreeTerminals {
  if (sessions === null) return { kind: "unknown" };
  const inside = sessions.filter((session) =>
    isInside(session.folder, worktreePath),
  );
  if (inside.some((session) => session.activeProcessName === undefined)) {
    return { kind: "unknown" };
  }
  return {
    kind: "read",
    running: inside.flatMap((session) =>
      typeof session.activeProcessName === "string"
        ? [
            {
              sessionId: session.sessionId,
              processName: session.activeProcessName,
            },
          ]
        : [],
    ),
  };
}

async function proveOnce(
  source: DoneWorktreeProofSource,
  hostId: string,
  paths: readonly string[],
  taskId: string,
): Promise<WorktreeProof> {
  const entries = await readEntries(source, hostId, paths);
  const sessions = entries.some(
    (entry) => listingVerdict(entry, taskId) === null,
  )
    ? await readTerminalSessions(source, hostId, taskId)
    : null;
  const rows = await Promise.all(
    entries.map(async (entry) => {
      // What the listing settles needs no other fact.
      const settled = listingVerdict(entry, taskId) !== null;
      const [changes, holders] = settled
        ? [UNREAD_CHANGES, []]
        : await Promise.all([
            readChanges(source, hostId, entry.worktreePath),
            readHolders(source, hostId, entry),
          ]);
      const facts: DoneWorktreeFacts = {
        entry,
        ...changes,
        holders,
        terminals: terminalsInside(sessions, entry.worktreePath),
      };
      return { hostId, facts, verdict: doneWorktreeVerdict(facts, taskId) };
    }),
  );
  return { rows, missing: paths.length - entries.length };
}

/** Out of attempts: what is still unresolved is asked about. */
function asAsked(found: FoundWorktree): FoundWorktree {
  if (found.verdict !== "unresolved") return found;
  return {
    ...found,
    verdict: found.facts.entry.inUse ? "running" : "at-risk",
  };
}

/**
 * Judges one computer's worktrees on facts read now, reading again while some
 * are not in. Throws when they cannot be read.
 */
export async function proveWorktrees(
  source: DoneWorktreeProofSource,
  hostId: string,
  paths: readonly string[],
  taskId: string,
): Promise<WorktreeProof> {
  for (let attempt = 1; ; attempt += 1) {
    const proof = await proveOnce(source, hostId, paths, taskId);
    if (
      proof.rows.every((row) => row.verdict !== "unresolved") ||
      attempt === FACTS_ATTEMPTS
    ) {
      return { ...proof, rows: proof.rows.map(asAsked) };
    }
    await new Promise<void>((resolve) => setTimeout(resolve, FACTS_RETRY_MS));
  }
}
