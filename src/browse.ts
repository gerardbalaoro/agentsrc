import wrapAnsi from "wrap-ansi";

import { Ui } from "#ui.ts";
import { openInEditor, openWithSystem } from "#util/open.ts";
import type { Workspace } from "#workspace.ts";

/** One entry of `list -i`. */
export interface BrowseEntry {
  name: string;
  /** Shown next to the focused entry, and matched by search. */
  hint: string | undefined;
  /** The lines of the entry's details box. */
  details: string[];
  /** What the editor action opens. Unset when there is nothing on disk to open. */
  file: string | undefined;
  /** The editor action's label, such as "Open in editor". */
  fileLabel: string;
  /** What "Show in file manager" opens. */
  folder: string | undefined;
  /** The manifest layer that declares the entry. Unset for an untracked entry. */
  workspace: Workspace | undefined;
  /** False when updating cannot change the entry, such as an MCP server without a package. */
  canUpdate: boolean;
}

/** A change chosen while browsing. Browsing ends so the command can run it with its usual output. */
export interface BrowseChoice {
  action: "update" | "remove";
  name: string;
  workspace: Workspace;
}

/**
 * Lets the user pick an entry, read its details, and open it, until they choose a change or
 * cancel. Escape or Ctrl+C at the list ends browsing; at the actions it returns to the list.
 * Each round starts on a clear alternate screen, so browsing leaves the scrollback as it was.
 */
export async function browse(title: string, message: string, entries: BrowseEntry[]) {
  return await Ui.onAlternateScreen(
    title,
    async (clear) => await browseRound({ message, entries, clear })
  );
}

interface Round {
  message: string;
  entries: BrowseEntry[];
  clear: () => void;
  /** The entry the list starts on: the one the previous round showed. */
  initial?: string;
  /** A failure of the previous round's action, shown above the list. */
  warning?: string;
}

async function browseRound(round: Round): Promise<BrowseChoice | undefined> {
  round.clear();

  if (round.warning !== undefined) {
    Ui.warn(round.warning);
  }

  const options = round.entries.map((entry) => ({
    value: entry.name,
    label: entry.name,
    hint: entry.hint,
  }));

  const name = await Ui.find(round.message, options, round.initial);
  const entry = round.entries.find((item) => item.name === name);

  if (entry === undefined) {
    return;
  }

  Ui.note(entry.name, entry.details);
  const action = await Ui.pick(`What do you want to do with ${entry.name}?`, getActions(entry));

  if ((action === "update" || action === "remove") && entry.workspace !== undefined) {
    return { action, name: entry.name, workspace: entry.workspace };
  }

  const next = { ...round, initial: entry.name, warning: undefined };

  try {
    if (action === "edit" && entry.file !== undefined) {
      await openInEditor(entry.file);
    } else if (action === "reveal" && entry.folder !== undefined) {
      await openWithSystem(entry.folder);
    }
  } catch (error) {
    const warning = error instanceof Error ? error.message : String(error);

    return await browseRound({ ...next, warning });
  }

  return await browseRound(next);
}

function getActions(entry: BrowseEntry) {
  return [
    ...(entry.file === undefined ? [] : [{ value: "edit", label: entry.fileLabel }]),
    ...(entry.folder === undefined ? [] : [{ value: "reveal", label: "Show in file manager" }]),
    ...(entry.workspace !== undefined && entry.canUpdate
      ? [{ value: "update", label: "Update" }]
      : []),
    ...(entry.workspace === undefined ? [] : [{ value: "remove", label: "Remove" }]),
    { value: "back", label: "Back to the list" },
  ];
}

/** The lines of a details box: the description, wrapped to the terminal, then labelled fields. */
export function describeDetails(fields: [label: string, value: string][], description?: string) {
  const width = Math.max((process.stderr.columns || 80) - 8, 40);
  const intro = description ? [...wrapAnsi(description, width).split("\n"), ""] : [];

  return [
    ...intro,
    ...fields.map(
      ([label, value]) => `${Ui.style("dim", `${label}:`, true, process.stderr)} ${value}`
    ),
  ];
}
