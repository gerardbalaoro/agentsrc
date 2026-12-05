import { existsSync } from "node:fs";

import { describeDetails } from "#browse.ts";
import type { BrowseEntry } from "#browse.ts";
import { describeServerRow, getListedRows } from "#mcp/index.ts";
import type { PickOption } from "#ui.ts";
import type { Workspace } from "#workspace.ts";

/** The entries of `mcp list -i`. "Open in editor" opens the manifest that declares the server. */
export async function getServerEntries(
  shared: Workspace,
  local: Workspace | undefined
): Promise<BrowseEntry[]> {
  const rows = await getListedRows(shared, local);

  return rows.map(({ row, isLocal }) => {
    const item = describeServerRow(row, isLocal, shared);
    const status: [string, string][] = item.status ? [["Status", item.status.text]] : [];
    const layer = isLocal ? local : shared;
    const owner = row.status === "untracked" ? undefined : layer;
    const manifest = row.declaredIn !== undefined && existsSync(row.declaredIn);

    return {
      name: row.name,
      hint: [item.status?.text, row.source].filter(Boolean).join(" · ") || undefined,
      details: describeDetails([...status, ["Source", item.location], ...item.fields]),
      file: manifest ? row.declaredIn : undefined,
      fileLabel: "Open its manifest in editor",
      folder: undefined,
      workspace: owner,
      canUpdate: owner !== undefined && isPackageServer(owner, row.name),
    };
  });
}

/**
 * The servers that `update -i` and `remove -i` offer: the ones the workspace's manifests declare.
 * Only a server from a package has versions to update.
 */
export function getServerOptions(workspace: Workspace, action: "update" | "remove"): PickOption[] {
  return Object.entries(workspace.manifest.mcp)
    .filter(([name]) => action === "remove" || isPackageServer(workspace, name))
    .map(([name, declared]) => ({
      value: name,
      label: name,
      hint: "package" in declared.entry ? declared.entry.package : undefined,
    }))
    .toSorted((left, right) => left.label.localeCompare(right.label));
}

function isPackageServer(workspace: Workspace, name: string) {
  const entry = workspace.manifest.mcp[name]?.entry;

  return entry !== undefined && "package" in entry;
}
