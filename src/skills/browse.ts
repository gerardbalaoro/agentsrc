import { existsSync } from "node:fs";
import path from "node:path";

import { describeDetails } from "#browse.ts";
import type { BrowseEntry } from "#browse.ts";
import { skillsDir } from "#scope.ts";
import { parseFrontmatter, sanitizeMetadata } from "#skills/discover.ts";
import { describeSkillRow, getListedRows, getSkillRows } from "#skills/index.ts";
import type { SkillRow } from "#skills/index.ts";
import type { PickOption } from "#ui.ts";
import { readText } from "#util/read-text.ts";
import type { Workspace } from "#workspace.ts";

/** The entries of `skills list -i`, with their descriptions and installed files. */
export async function getSkillEntries(
  shared: Workspace,
  local: Workspace | undefined
): Promise<BrowseEntry[]> {
  const rows = await getListedRows(shared, local);

  return await Promise.all(
    rows.map(async (row) => {
      const dir = path.join(skillsDir(shared.scope), row.name);
      const file = path.join(dir, "SKILL.md");
      const isInstalled = existsSync(file);
      const description = await readDescription(file);
      const item = describeSkillRow(row, shared, true);
      const status: [string, string][] = item.status ? [["Status", item.status.text]] : [];

      return {
        name: row.name,
        hint: describeHint(row, description),
        details: describeDetails([...status, ...item.fields, ["Path", item.location]], description),
        file: isInstalled ? file : undefined,
        fileLabel: "Open in editor",
        folder: isInstalled ? dir : undefined,
        workspace: getOwner(row, shared, local),
        canUpdate: true,
      };
    })
  );
}

/** The skills that `update -i` and `remove -i` offer: the ones the workspace's manifests declare. */
export async function getSkillOptions(workspace: Workspace): Promise<PickOption[]> {
  const rows = await getSkillRows(workspace);

  return await Promise.all(
    rows
      .filter((row) => row.status !== "untracked")
      .map(async (row) => {
        const file = path.join(skillsDir(workspace.scope), row.name, "SKILL.md");

        return {
          value: row.name,
          label: row.name,
          hint: describeHint(row, await readDescription(file)),
        };
      })
  );
}

/** The layer whose manifest declares the skill. An untracked skill has none. */
function getOwner(row: SkillRow, shared: Workspace, local: Workspace | undefined) {
  if (row.status === "untracked") {
    return;
  }

  return row.local ? local : shared;
}

/** A status that needs attention, then the description. */
function describeHint(row: SkillRow, description: string | undefined) {
  const status = row.status === "ok" || row.status === "untracked" ? undefined : row.status;
  const parts = [status, description].filter((part) => part !== undefined && part !== "");

  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** The `description` of an installed `SKILL.md`. Unset when the skill is missing or has none. */
async function readDescription(file: string) {
  const text = await readText(file);
  const description = text === undefined ? undefined : parseFrontmatter(text).data?.description;

  return description === undefined ? undefined : sanitizeMetadata(description);
}
