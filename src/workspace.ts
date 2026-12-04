import { OperationError, UsageError } from "#errors.ts";
import type { HarnessId } from "#harness/ids.ts";
import { displayPath, displaySource, labelField } from "#ledger.ts";
import type { Change } from "#ledger.ts";
import { assertPrivateFiles, findRepository, withCheckoutLock } from "#local/git.ts";
import {
  createAgentsLock,
  readAgentsLock,
  readAgentsLockFile,
  writeAgentsLock,
} from "#lock/agents-lock.ts";
import type { AgentsLock, LockedServer } from "#lock/agents-lock.ts";
import { resolveLayers } from "#manifest/extends.ts";
import { parseManifest } from "#manifest/load.ts";
import { mergeLayers } from "#manifest/merge.ts";
import type { ResolvedManifest } from "#manifest/merge.ts";
import {
  agentsLockPath,
  hasEntry,
  localLockPath,
  localManifestPath,
  manifestPath,
  resolveScope,
  skillsLockPath,
} from "#scope.ts";
import type { Scope } from "#scope.ts";
import { Ui } from "#ui.ts";
import { isSameValue } from "#util/config-value.ts";
import type { ConfigValue } from "#util/config-value.ts";
import { readText } from "#util/read-text.ts";

/** The flags that every command accepts. */
export interface CommonFlags {
  global: boolean;
  /** `--local`: use the private manifest of the project checkout instead of the shared one. */
  local?: boolean;
  /** `--agent`: limits the run to these harnesses. */
  agents: HarnessId[] | undefined;
  yes: boolean;
  dryRun: boolean;
  /** Fail, and write nothing, when the manifest and the locks disagree. */
  frozen: boolean;
}

/** Everything a command needs to know about the scope it runs in. */
export interface Workspace {
  scope: Scope;
  /** The scope's own manifest. `add` and `remove` write only to this file. */
  manifestFile: string;
  manifest: ResolvedManifest;
  /** The lock on disk, or an empty one when the scope has none. */
  lock: AgentsLock;
  /** False when the scope has no `agents.lock` yet. */
  hasLock: boolean;
  /** SHA-256 of every remote manifest that this run read, by URL. */
  remoteHashes: Record<string, string>;
  flags: CommonFlags;
  /** Remote pin changes awaiting approval in the interactive preview. */
  remoteChanges?: string[];
  /** The other manifest of a project checkout. Unset in global scope. */
  peer: Peer | undefined;
  /**
   * Skill names that an earlier step of this command removes from the other layer. A dry run has
   * not removed their files, so its plan treats them as gone.
   */
  released?: Pick<Released, "skills">;
  /**
   * In a dry run, the MCP servers that earlier steps of this command would have written or
   * removed, by harness config. Both layers of a checkout share it, so each plan starts from the
   * harness state that a real run would leave. Unset outside a dry run.
   */
  simulated?: Simulation;
}

/** What earlier steps of a dry run would have written, had they run. */
export interface Simulation {
  /**
   * Harness configs: by `getSimulationKey`, each server name maps to its written config, or to
   * `undefined` when it was removed.
   */
  servers: Map<string, Map<string, ConfigValue | undefined>>;
  /** The MCP servers that each lock would record, by lock file. */
  locks: Map<string, Record<string, LockedServer>>;
}

/** Skill and MCP server names, as one layer of a checkout gives them up. */
export interface Released {
  skills: Set<string>;
  mcp: Set<string>;
}

/**
 * The other manifest of a project checkout: the local one for the shared manifest, and the reverse.
 * A name that the peer declares or owns cannot be used, even with `--force`, so that a shared
 * command never takes over or publishes a private entry.
 */
export interface Peer {
  manifestFile: string;
  /** Skill names that the peer declares or owns. */
  skills: Set<string>;
  /** MCP server names that the peer declares or owns. */
  mcp: Set<string>;
  /** The peer's `agents`. A local manifest without `agents` uses the shared value. */
  agents: HarnessId[] | undefined;
}

/**
 * Reads the manifest, everything it extends, and the lock. A remote manifest whose content differs
 * from the lock needs the user's approval, because it can declare commands that harnesses run.
 */
export async function loadWorkspace(
  flags: CommonFlags,
  cwd = process.cwd(),
  options: { reviewRemoteChanges?: boolean } = {}
): Promise<Workspace> {
  if (flags.local) {
    if (flags.global) {
      throw new UsageError("--local and --global cannot be used together.");
    }

    const shared = await loadWorkspace({ ...flags, local: false }, cwd, options);

    return await loadLocalWorkspace(shared);
  }

  const scope = resolveScope({ cwd, global: flags.global });
  const manifestFile = manifestPath(scope);
  const existing = await readAgentsLock(scope);
  const lock = existing ?? createAgentsLock();

  const lockedHashes = Object.fromEntries(
    Object.entries(lock.extends).map(([url, pin]) => [url, pin.sha256])
  );

  const current = await resolveLayers(manifestFile, lockedHashes, "network");
  const manifest = mergeLayers(current.layers);

  const remoteUrls = new Set([...Object.keys(lockedHashes), ...Object.keys(current.remoteHashes)]);

  const hasRemoteDrift = [...remoteUrls].some(
    (url) => lockedHashes[url] !== current.remoteHashes[url]
  );

  const changed = Object.keys(lockedHashes).filter((url) => {
    const hash = current.remoteHashes[url];

    return hash !== undefined && hash !== lockedHashes[url];
  });

  if (changed.length > 0 && !options.reviewRemoteChanges) {
    const locked = await resolveLockedManifest(manifestFile, lockedHashes);
    await approveRemoteChange(changed, describeChange(locked, manifest), flags);
  }

  if (flags.frozen && hasRemoteDrift) {
    throw new OperationError(
      "A frozen run does not accept added, removed or changed remote manifest pins."
    );
  }

  return {
    flags,
    hasLock: existing !== undefined,
    lock,
    manifest,
    manifestFile,
    peer: scope.kind === "project" ? await readLocalPeer(scope.root) : undefined,
    remoteChanges: options.reviewRemoteChanges
      ? [...remoteUrls].filter((url) => lockedHashes[url] !== current.remoteHashes[url])
      : [],
    remoteHashes: current.remoteHashes,
    scope,
    simulated: flags.dryRun ? { locks: new Map(), servers: new Map() } : undefined,
  };
}

/** True when the project checkout at `root` has a local manifest or local lock. */
export function hasLocalLayer(root: string) {
  return hasEntry(localManifestPath(root)) || hasEntry(localLockPath(root));
}

/**
 * Opens the private layer of the checkout that `shared` belongs to. Its manifest is one plain
 * file: it inherits nothing except the shared `agents`, and it cannot extend other manifests.
 */
export async function loadLocalWorkspace(shared: Workspace): Promise<Workspace> {
  if (shared.scope.kind !== "project") {
    throw new UsageError("The local manifest belongs to a project. It has no global scope.");
  }

  const repository = await findRepository(shared.scope.root);
  const scope = { kind: "project", local: { repository }, root: shared.scope.root } as const;
  const manifestFile = manifestPath(scope);
  // A local manifest or lock that Git publishes, or that links elsewhere, is not private, so every
  // command stops here.
  await assertPrivateFiles(scope, [manifestFile, agentsLockPath(scope), skillsLockPath(scope)]);
  const existing = await readAgentsLock(scope);
  const lock = existing ?? createAgentsLock();
  // A dry run that pruned this layer earlier in the command left its lock unwritten.
  const simulated = shared.simulated?.locks.get(agentsLockPath(scope));

  return {
    flags: { ...shared.flags, local: true },
    hasLock: existing !== undefined,
    lock: simulated === undefined ? lock : { ...lock, mcp: simulated },
    manifest: await readLocalManifest(manifestFile, shared.manifest.agents),
    manifestFile,
    peer: {
      agents: shared.manifest.agents,
      manifestFile: shared.manifestFile,
      mcp: new Set([...Object.keys(shared.manifest.mcp), ...Object.keys(shared.lock.mcp)]),
      skills: new Set([...Object.keys(shared.manifest.skills), ...shared.lock.skills]),
    },
    remoteChanges: [],
    remoteHashes: {},
    scope,
    simulated: shared.simulated,
  };
}

/**
 * Runs `step` while no other agentsrc run can change the local layer of the checkout, when the
 * step may write: in the local layer, or in a shared layer whose checkout has a local layer. The
 * local manifest and lock, or the shared layer's view of them, are read again under the lock, so
 * a change that another run made after the workspace was loaded is not lost. The lock is
 * reentrant, so a command can hold it across several steps.
 */
export async function withLocalState<Result>(workspace: Workspace, step: () => Promise<Result>) {
  const { flags, scope } = workspace;
  const canWrite = !flags.dryRun && !flags.frozen;
  const isProject = scope.kind === "project";

  if (!canWrite || !isProject || (scope.local === undefined && !hasLocalLayer(scope.root))) {
    return await step();
  }

  return await withCheckoutLock(scope.root, async () => {
    await refreshLocalState(workspace);

    return await step();
  });
}

/** Reads the local manifest and lock again into `workspace`, or the shared layer's peer. */
async function refreshLocalState(workspace: Workspace) {
  if (workspace.scope.local === undefined) {
    workspace.peer = await readLocalPeer(workspace.scope.root);

    return;
  }

  const existing = await readAgentsLock(workspace.scope);
  workspace.lock = existing ?? createAgentsLock();
  workspace.hasLock = existing !== undefined;
  workspace.manifest = await readLocalManifest(workspace.manifestFile, workspace.peer?.agents);
}

/**
 * Fails when the workspace declares a name that its peer declares or owns. `--force` does not
 * change this: a name belongs to one manifest only.
 */
export function assertOwnNames(workspace: Workspace, table: "skills" | "mcp") {
  const { peer } = workspace;

  if (peer === undefined) {
    return;
  }

  const taken = Object.keys(workspace.manifest[table])
    .filter((name) => peer[table].has(name))
    .toSorted();

  if (taken.length > 0) {
    const label = table === "skills" ? "skill" : "MCP server";

    throw new OperationError(
      `The ${label} name ${taken.join(", ")} is used by both ${workspace.manifestFile} and ${peer.manifestFile}. A name can belong to only one of them. Remove it from one manifest first.`
    );
  }
}

/**
 * Records that the other layer gave up `released`: the names are no longer the peer's, and a dry
 * run plans as if their skill files were already gone. `simulated` covers the MCP servers.
 */
export function releasePeerNames(workspace: Workspace, released: Released) {
  const { peer } = workspace;

  if (peer !== undefined) {
    workspace.peer = {
      ...peer,
      mcp: new Set([...peer.mcp].filter((name) => !released.mcp.has(name))),
      skills: new Set([...peer.skills].filter((name) => !released.skills.has(name))),
    };
  }

  if (workspace.flags.dryRun) {
    workspace.released = {
      skills: new Set([...(workspace.released?.skills ?? []), ...released.skills]),
    };
  }
}

/** A hint for a name that the workspace does not declare, when its peer does. */
export function describePeerName(workspace: Workspace, table: "skills" | "mcp", name: string) {
  if (workspace.peer?.[table].has(name) !== true) {
    return "";
  }

  return workspace.scope.local
    ? ` ${name} is in the shared manifest. Run the command without --local.`
    : ` ${name} is in the local manifest. Run the command with --local.`;
}

async function readLocalManifest(
  file: string,
  inheritedAgents: HarnessId[] | undefined
): Promise<ResolvedManifest> {
  const text = await readText(file);

  if (text === undefined) {
    return { agents: inheritedAgents, mcp: {}, skills: {} };
  }

  const location = { kind: "file", path: file } as const;
  const manifest = parseManifest(text, location);

  if (manifest.extends.length > 0) {
    throw new UsageError(
      `${file} uses \`extends\`. A local manifest cannot extend other manifests.`
    );
  }

  const resolved = mergeLayers([{ location, manifest }]);

  return { ...resolved, agents: resolved.agents ?? inheritedAgents };
}

/** The names that the local manifest of the checkout at `root` declares or owns. */
export async function readLocalPeer(root: string): Promise<Peer | undefined> {
  const manifestFile = localManifestPath(root);
  const text = await readText(manifestFile);
  const lock = await readAgentsLockFile(localLockPath(root));

  if (text === undefined && lock === undefined) {
    return undefined;
  }

  const manifest =
    text === undefined ? undefined : parseManifest(text, { kind: "file", path: manifestFile });

  return {
    agents: manifest?.agents,
    manifestFile,
    mcp: new Set([...declared(manifest?.mcp), ...Object.keys(lock?.mcp ?? {})]),
    skills: new Set([...declared(manifest?.skills), ...(lock?.skills ?? [])]),
  };
}

/** The names of the entries that a manifest table declares and does not disable. */
function declared<Entry>(entries: Record<string, Entry | false> | undefined) {
  return Object.entries(entries ?? {}).flatMap(([name, entry]) => (entry === false ? [] : [name]));
}

/**
 * Writes the lock with this run's remote manifest hashes, and makes it the workspace's lock, so a
 * later step in the same command starts from it. On a dry run it writes nothing.
 */
export async function saveLock(workspace: Workspace, lock: AgentsLock) {
  if (workspace.flags.dryRun) {
    return;
  }

  const pins = Object.entries(workspace.remoteHashes).map(([url, sha256]) => [url, { sha256 }]);
  const saved = { ...lock, extends: Object.fromEntries(pins) };
  await writeAgentsLock(workspace.scope, saved);
  workspace.lock = saved;
  workspace.hasLock = true;
}

/** The manifest as the lock pins it, or `unavailable` when a pinned copy is no longer cached. */
async function resolveLockedManifest(manifestFile: string, lockedHashes: Record<string, string>) {
  try {
    const locked = await resolveLayers(manifestFile, lockedHashes, "lock");

    return mergeLayers(locked.layers);
  } catch {
    return "unavailable";
  }
}

async function approveRemoteChange(
  urls: string[],
  changes: Change[] | undefined,
  flags: CommonFlags
) {
  Ui.warn("Inherited manifests changed since they were locked.");

  for (const url of urls) {
    Ui.info(`  ${displayField("url", url)}`);
  }

  if (changes === undefined) {
    Ui.info("The locked copy is no longer available, so arc cannot show what changed.");
  } else if (changes.length === 0) {
    Ui.info("No skill or MCP server changed.");
  } else if (!flags.frozen && (flags.yes || flags.dryRun)) {
    Ui.inheritedChanges(changes);
  } else {
    Ui.showInherited(changes);
  }

  if (flags.frozen) {
    throw new OperationError("A frozen run does not accept inherited manifest changes.");
  }

  if (flags.yes || flags.dryRun) {
    return;
  }

  if (!Ui.isInteractive()) {
    Ui.hint(`Review them with ${Ui.code("--dry-run")}, or accept them with ${Ui.code("--yes")}.`);
    throw new OperationError("These changes need your approval before arc applies them.");
  }

  if (!(await Ui.confirm("Accept these changes and update the lock?"))) {
    throw new OperationError("You declined the inherited changes.");
  }
}

function describeChange(locked: ResolvedManifest | "unavailable", current: ResolvedManifest) {
  if (locked === "unavailable") {
    return;
  }

  return [
    ...describeTable("skill", locked.skills, current.skills),
    ...describeTable("mcp", locked.mcp, current.mcp),
  ];
}

function describeTable<Entry extends object>(
  kind: Change["kind"],
  locked: Record<string, { entry: Entry }>,
  current: Record<string, { entry: Entry }>
) {
  const names = [...new Set([...Object.keys(locked), ...Object.keys(current)])].toSorted();

  return names.flatMap((name): Change[] => {
    const before = new Map<string, ConfigValue>(Object.entries(locked[name]?.entry ?? {}));
    const after = new Map<string, ConfigValue>(Object.entries(current[name]?.entry ?? {}));
    const keys = [...new Set([...before.keys(), ...after.keys()])].toSorted();

    const fields = keys.flatMap((key): [string, string][] => {
      const oldValue = before.get(key);
      const newValue = after.get(key);

      if (isSameValue(oldValue, newValue)) {
        return [];
      }

      if (["headers", "env", "args"].includes(key)) {
        return [[labelField(key), "Changed"]];
      }

      const value =
        locked[name] && current[name]
          ? `${displayField(key, oldValue)} → ${displayField(key, newValue)}`
          : displayField(key, newValue ?? oldValue);

      return [[labelField(key), value]];
    });

    if (fields.length === 0) {
      return [];
    }

    const actions = { added: "add", removed: "remove", changed: "update" } as const;
    const status = locked[name] ? "changed" : "added";
    const action = current[name] ? actions[status] : actions.removed;

    const detail = fields.map(([label, value]) => `${label}: ${value}`).join(", ");

    return [{ action, kind, name, detail, fields }];
  });
}

function displayField(key: string, value: ConfigValue | undefined): string {
  if (value === undefined) {
    return "(unset)";
  }

  if (Array.isArray(value)) {
    return value.map((item) => displayField(key, item)).join(", ");
  }

  const text = String(value).replaceAll(/[\r\n]/gu, " ");

  return key === "url" || key === "source" ? displaySource(text) : displayPath(text);
}

/**
 * Reads the manifest again after a command edited it. The lock in memory is kept, and a changed
 * remote manifest is not asked about twice in one command.
 */
export async function reloadWorkspace(workspace: Workspace): Promise<Workspace> {
  if (workspace.scope.local) {
    const manifest = await readLocalManifest(workspace.manifestFile, workspace.peer?.agents);

    return { ...workspace, manifest };
  }

  const current = await resolveLayers(workspace.manifestFile, workspace.remoteHashes, "lock");

  return {
    ...workspace,
    manifest: mergeLayers(current.layers),
    remoteHashes: current.remoteHashes,
  };
}
