import { OperationError, UsageError } from "#errors.ts";
import type { Adapter } from "#harness/registry.ts";
import { assertExcludable, excludeLocalPaths } from "#local/git.ts";
import {
  commitManifestChange,
  prepareManifestEntries,
  disableManifestEntry,
  removeManifestEntry,
} from "#manifest/edit.ts";
import type { ManifestChange } from "#manifest/edit.ts";
import { applyActions } from "#mcp/apply.ts";
import { parseEnvValue, hasReference } from "#mcp/env.ts";
import { describeAction, planServers, simulatePlan } from "#mcp/plan.ts";
import type { Action, Plan, PlanOptions, ServerRow } from "#mcp/plan.ts";
import type { NamedEntry } from "#mcp/spec.ts";
import { agentsLockPath, skillsLockPath } from "#scope.ts";
import { Ui } from "#ui.ts";
import type { ConfigTable } from "#util/config-value.ts";
import {
  assertOwnNames,
  describePeerName,
  reloadWorkspace,
  saveLock,
  withLocalState,
} from "#workspace.ts";
import type { Workspace } from "#workspace.ts";

/** Makes every harness config match the manifest. */
export async function installServers(workspace: Workspace, options: { force: boolean }) {
  await withLocalState(workspace, async () => {
    await install(workspace, { force: options.force, resolve: true, update: "none" });
  });
}

/** Adds a server to the scope's own manifest, then installs it. */
export async function addServer(
  workspace: Workspace,
  { name, entry }: NamedEntry,
  options: { force: boolean }
) {
  warnAboutSecrets(name, ("url" in entry ? entry.headers : entry.env) ?? {});
  // The manifest is read, planned, written and installed while no other run changes the layer.
  await withLocalState(workspace, async () => {
    await addToManifest(workspace, { name, entry }, options);
  });
}

async function addToManifest(
  workspace: Workspace,
  { name, entry }: NamedEntry,
  options: { force: boolean }
) {
  const { agents } = workspace.flags;
  const recorded = agents ? { ...entry, agents } : entry;

  const change = await prepareManifestEntries(
    workspace.manifestFile,
    "mcp",
    [{ name, entry: recorded }],
    options
  );

  const candidate = {
    ...workspace,
    manifest: {
      ...workspace.manifest,
      mcp: {
        ...workspace.manifest.mcp,
        [name]: {
          declaredIn: { kind: "file", path: workspace.manifestFile } as const,
          entry: recorded,
        },
      },
    },
  };

  await install(candidate, { force: options.force, resolve: true, update: "none" }, change);
}

/** Moves package entries to the newest version their range allows. Never edits the manifest. */
export async function updateServers(workspace: Workspace, names: string[]) {
  await withLocalState(workspace, async () => {
    await runUpdate(workspace, names);
  });
}

async function runUpdate(workspace: Workspace, names: string[]) {
  const unknown = names.filter((name) => !(name in workspace.manifest.mcp));

  if (unknown.length > 0) {
    throw unknownServers(workspace, unknown);
  }

  const update = names.length > 0 ? names : "all";
  await install(workspace, { force: false, resolve: true, update });
}

/**
 * Prints each server with its status. The local layer adds its own servers, marked as local; the
 * shared listing already reports untracked servers.
 */
export async function listServers(
  shared: Workspace,
  local: Workspace | undefined,
  options: { json: boolean }
) {
  const sharedRows = await listRows(shared);
  const localRows = local === undefined ? [] : await listRows(local);

  const rows = [
    ...sharedRows.map((row) => ({ row, isLocal: false })),
    ...localRows.filter((row) => row.status !== "untracked").map((row) => ({ row, isLocal: true })),
  ];

  if (options.json) {
    Ui.json(rows.map(({ row, isLocal }) => toJsonRow(row, isLocal)));

    return;
  }

  for (const { row, isLocal } of rows) {
    const harnesses = row.harnesses.join(", ");
    const origin = describeOrigin(row, isLocal, shared);

    const issues =
      row.issues?.map((issue) => `${issue.harness}: ${issue.message}`).join("; ") ?? "";

    Ui.print(
      [row.status.padEnd(9), row.name, row.source, harnesses, origin, issues].join("\t").trimEnd()
    );
  }
}

/** A local row is marked `local`; a shared row keeps the fields it always had. */
function toJsonRow(row: ServerRow, isLocal: boolean): ConfigTable {
  const json: ConfigTable = { ...row, declaredIn: row.declaredIn ?? null };

  if (isLocal) {
    json.local = true;
  }

  return json;
}

/** `local` for a local server, the extended manifest for an inherited one, otherwise nothing. */
function describeOrigin(row: ServerRow, isLocal: boolean, shared: Workspace) {
  if (isLocal) {
    return "local";
  }

  return row.declaredIn === shared.manifestFile ? "" : (row.declaredIn ?? "");
}

async function listRows(workspace: Workspace) {
  const plan = await planServers(workspace, {
    force: false,
    resolve: false,
    update: "none",
    reportUnsupported: true,
  });

  return plan.rows;
}

/** Removes servers from the manifest, then from the harness configs and the lock. */
export async function removeServers(workspace: Workspace, names: string[]) {
  await withLocalState(workspace, async () => {
    await runRemove(workspace, names);
  });
}

async function runRemove(workspace: Workspace, names: string[]) {
  const unknown = names.filter((name) => !(name in workspace.manifest.mcp));

  if (unknown.length > 0) {
    throw unknownServers(workspace, unknown);
  }

  if (workspace.flags.dryRun) {
    Ui.info(`Would remove from ${workspace.manifestFile}: ${names.join(", ")}`);

    return;
  }

  if (workspace.scope.local) {
    // The harness changes are checked before the manifest changes, so a refusal leaves it intact.
    const mcp = Object.fromEntries(
      Object.entries(workspace.manifest.mcp).filter(([name]) => !names.includes(name))
    );

    const candidate = { ...workspace, manifest: { ...workspace.manifest, mcp } };
    const plan = await planServers(candidate, { force: false, resolve: false, update: "none" });
    await prepareAdapters(candidate, plan.actions);
  }

  for (const name of names) {
    // Each edit rewrites the manifest, so the edits must run in order.
    // oxlint-disable-next-line no-await-in-loop
    await removeFromManifest(workspace, name);
  }

  const reloaded = await reloadWorkspace(workspace);
  await install(reloaded, { force: false, resolve: true, update: "none" });
}

async function removeFromManifest(workspace: Workspace, name: string) {
  const isRemoved = await removeManifestEntry(workspace.manifestFile, "mcp", name);
  const reloaded = await reloadWorkspace(workspace);
  const isInherited = name in reloaded.manifest.mcp;

  // An extended manifest still declares it, so this manifest must turn it off.
  if (!isRemoved || isInherited) {
    await disableManifestEntry(workspace.manifestFile, "mcp", name);
  }
}

async function install(workspace: Workspace, options: PlanOptions, change?: ManifestChange) {
  assertOwnNames(workspace, "mcp");
  const plan = await planServers(workspace, options);
  const canWrite = !workspace.flags.dryRun && !workspace.flags.frozen;

  // The local layer keeps its manifest and locks out of Git before it writes any of them.
  if (workspace.scope.local && canWrite) {
    await excludeLocalFiles(workspace);
  }

  const hasDeclared = Object.keys(workspace.manifest.mcp).length > 0;

  // Without a target nothing is installed, but servers of a dropped harness are still removed.
  if (hasDeclared && !plan.hasTargets) {
    Ui.warn(
      "No harness is set in `agents` and none was detected, so no MCP server was installed. Set `agents` in the manifest."
    );
  }

  if (plan.clashes.length > 0) {
    throw new OperationError(
      `These MCP servers are already in a harness config and agentsrc did not install them:\n${plan.clashes.map((clash) => `  ${clash}`).join("\n")}\nRename one of them, or use --force to replace them.`
    );
  }

  const steps = plan.actions.map((action) => `  ${describeAction(action)}`);

  if (workspace.flags.frozen) {
    failIfOutOfDate(workspace, plan, steps);

    return;
  }

  if (workspace.flags.dryRun) {
    // The local layer's checks only read, so a dry run fails where the real run would.
    if (workspace.scope.local) {
      await assertExcludable(workspace.scope, getLocalFiles(workspace));
      await prepareAdapters(workspace, plan.actions);
    }

    Ui.info(steps.length > 0 ? `MCP plan:\n${steps.join("\n")}` : "MCP servers are up to date.");
    simulatePlan(workspace, plan.actions, plan.locked);

    return;
  }

  await prepareAdapters(workspace, plan.actions);
  const applied: Action[] = [];

  const apply = async () => {
    try {
      await applyActions(workspace.scope, plan.actions, (action) => applied.push(action));
    } catch (error) {
      // A harness that was written before another one failed keeps its server. The lock records
      // it, so a later run removes or replaces it, and no other layer can take it over.
      await saveLock(workspace, { ...workspace.lock, mcp: keepApplied(workspace, plan, applied) });

      throw error;
    }

    await saveLock(workspace, { ...workspace.lock, mcp: plan.locked });
  };

  await (change === undefined ? apply() : commitManifestChange(change, apply));

  if (plan.actions.length === 0 && (plan.hasTargets || !hasDeclared)) {
    Ui.info("MCP servers are up to date.");
  }
}

/**
 * Removes the servers that the local lock still owns although the local manifest no longer
 * declares them, and changes nothing else. A shared install that runs next may then use their
 * names. Returns the names that the local layer gives up; a dry run only reports them.
 */
export async function pruneServers(workspace: Workspace): Promise<Set<string>> {
  return await withLocalState(workspace, async () => await runPrune(workspace));
}

async function runPrune(workspace: Workspace): Promise<Set<string>> {
  const owned = workspace.lock.mcp;
  const stale = Object.keys(owned).filter((name) => workspace.manifest.mcp[name] === undefined);

  if (stale.length === 0) {
    return new Set();
  }

  if (workspace.flags.frozen) {
    throw new OperationError(
      `The manifest and agents.lock disagree about the MCP servers: ${stale.join(", ")} ${stale.length === 1 ? "is" : "are"} no longer declared.`
    );
  }

  // Only managed entries are planned, and no version is resolved: only the cleanup is used.
  const kept = Object.entries(workspace.manifest.mcp).filter(([name]) => name in owned);

  const candidate: Workspace = {
    ...workspace,
    manifest: { ...workspace.manifest, mcp: Object.fromEntries(kept) },
    peer: undefined,
  };

  const plan = await planServers(candidate, { force: false, resolve: false, update: "none" });
  const staleNames = new Set(stale);

  const actions = plan.actions.filter(
    (action) => action.kind === "remove" && staleNames.has(action.name)
  );

  // A server that a harness outside `--agent` still holds stays owned.
  const released = new Set(stale.filter((name) => plan.locked[name] === undefined));

  const mcp = Object.fromEntries(Object.entries(owned).filter(([name]) => !released.has(name)));

  if (workspace.flags.dryRun) {
    await assertExcludable(workspace.scope, getLocalFiles(workspace));
    await prepareAdapters(workspace, actions);
    const steps = actions.map((action) => `  ${describeAction(action)}`);
    Ui.info(steps.length > 0 ? `MCP plan:\n${steps.join("\n")}` : "MCP servers are up to date.");
    simulatePlan(workspace, actions, mcp);

    return released;
  }

  await excludeLocalFiles(workspace);
  await prepareAdapters(workspace, actions);
  await applyActions(workspace.scope, actions);
  await saveLock(workspace, { ...workspace.lock, mcp });

  return released;
}

/**
 * Checks the prerequisites of every harness that the actions write, before any of them runs. Each
 * adapter hears the names of the servers it adds.
 */
async function prepareAdapters(workspace: Workspace, actions: Action[]) {
  const names = new Map<Adapter, string[]>();

  for (const action of actions) {
    // A local removal also writes a harness config, which must be checked first as well.
    if (action.kind === "add" || workspace.scope.local) {
      const added = action.kind === "add" ? [action.server.name] : [];
      names.set(action.adapter, [...(names.get(action.adapter) ?? []), ...added]);
    }
  }

  await Promise.all(
    [...names].map(([adapter, written]) => adapter.mcp.prepare?.(workspace.scope, written))
  );
}

/** The lock after a failed apply: the previous entries, and each server that was written. */
function keepApplied(workspace: Workspace, plan: Plan, applied: Action[]) {
  const mcp = { ...workspace.lock.mcp };

  for (const action of applied) {
    const name = action.kind === "add" ? action.server.name : undefined;
    const pin = name === undefined ? undefined : plan.locked[name];

    if (name !== undefined && pin !== undefined) {
      mcp[name] = pin;
    }
  }

  return mcp;
}

async function excludeLocalFiles(workspace: Workspace) {
  await excludeLocalPaths(workspace.scope, getLocalFiles(workspace));
}

/** The local manifest and locks, which the local layer keeps out of Git. */
function getLocalFiles(workspace: Workspace) {
  const { scope } = workspace;

  return [workspace.manifestFile, agentsLockPath(scope), skillsLockPath(scope)];
}

/** A frozen run changes nothing. It fails when a normal run would change something. */
function failIfOutOfDate(workspace: Workspace, plan: Plan, steps: string[]) {
  const isManaging = Object.keys(plan.locked).length > 0 || plan.actions.length > 0;

  if (isManaging && !workspace.hasLock) {
    throw new OperationError("There is no agents.lock. A frozen run needs one.");
  }

  if (plan.isLockStale) {
    throw new OperationError("The manifest and agents.lock disagree about the MCP servers.");
  }

  if (steps.length > 0) {
    throw new OperationError(
      `The harness configs are out of date. A normal run would do this:\n${steps.join("\n")}`
    );
  }
}

function unknownServers(workspace: Workspace, names: string[]) {
  const hints = names.map((name) => describePeerName(workspace, "mcp", name)).join("");

  return new UsageError(
    `${workspace.manifestFile} declares no MCP server named ${names.join(", ")}.${hints}`
  );
}

/** A literal secret on the command line ends up in the manifest. Suggest a reference. */
function warnAboutSecrets(name: string, values: Record<string, string>) {
  const literal = Object.entries(values).flatMap(([key, value]) =>
    hasReference(parseEnvValue(value, key)) ? [] : [key]
  );

  if (literal.length > 0) {
    Ui.warn(
      `mcp.${name}: ${literal.join(", ")} is written to the manifest as given. For a secret, use a reference such as \${${literal[0]}}.`
    );
  }
}
