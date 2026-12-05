import { text, wrap } from "tui";
import type { Frame, Key } from "tui";

import {
  drawFooter,
  drawHeader,
  drawLine,
  drawListScreen,
  editQuery,
  filterEntries,
  getLetter,
  getListRows,
  isEnter,
  moveCursor,
  runPanel,
  Styles,
} from "#interactive/panel.ts";
import type { ListEntry, PanelApp } from "#interactive/panel.ts";
import { openInEditor, openWithSystem } from "#util/open.ts";
import type { Workspace } from "#workspace.ts";

/** One entry of `list -i`. */
export interface BrowseEntry extends ListEntry {
  /** Labelled details, such as the source and the agents. */
  fields: [label: string, value: string][];
  /** What the editor action opens. Unset when there is nothing on disk to open. */
  file: string | undefined;
  /** The editor action's label, such as "edit". */
  fileLabel: string;
  /** What the file manager action opens. */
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

/** Where the user was: kept when the panel closes for an editor and opens again. */
export interface BrowseView {
  query: string;
  focused: string | undefined;
  isOpen: boolean;
  notice?: string;
}

export interface BrowseOptions {
  title: string;
  entries: BrowseEntry[];
  /** Asks before a removal. `--yes` and `--dry-run` turn it off. */
  confirmRemoval: boolean;
}

export type BrowseOutcome =
  | { kind: "quit" }
  | { kind: "change"; choice: BrowseChoice }
  | { kind: "edit"; file: string; view: BrowseView };

const StartView: BrowseView = { query: "", focused: undefined, isOpen: false };
const ListHints = "type to filter · ↑↓ move · enter details · esc quit";

/**
 * Shows the entries in one full-screen panel until the user quits or chooses a change. The panel
 * closes while an editor runs, so a terminal editor gets the screen, then opens where it was.
 */
export async function browse(
  options: BrowseOptions,
  view: BrowseView = StartView
): Promise<BrowseChoice | undefined> {
  const outcome = await runPanel<BrowseOutcome>((done) => createBrowser(options, view, done));

  if (outcome.kind === "quit") {
    return;
  }

  if (outcome.kind === "change") {
    return outcome.choice;
  }

  try {
    await openInEditor(outcome.file);

    return await browse(options, outcome.view);
  } catch (error) {
    const notice = error instanceof Error ? error.message : "The editor did not start.";

    return await browse(options, { ...outcome.view, notice });
  }
}

/**
 * The panel as a `tui` app: a filterable list with the focused entry's description, and a details
 * view with single-key actions. Escape goes back from details, then clears the filter, then quits.
 */
export function createBrowser(
  options: BrowseOptions,
  view: BrowseView,
  onDone: (outcome: BrowseOutcome) => void
): PanelApp {
  const state = {
    query: view.query,
    isOpen: view.isOpen,
    isConfirming: false,
    notice: view.notice,
    cursor: 0,
    isDone: false,
  };

  const getVisible = () => filterEntries(options.entries, state.query);

  state.cursor = Math.max(
    0,
    getVisible().findIndex((entry) => entry.name === view.focused)
  );

  const getFocused = () => {
    const visible = getVisible();
    state.cursor = Math.min(state.cursor, Math.max(0, visible.length - 1));

    return visible[state.cursor];
  };

  const finish = (outcome: BrowseOutcome) => {
    if (!state.isDone) {
      state.isDone = true;
      onDone(outcome);
    }
  };

  const change = (action: BrowseChoice["action"], entry: BrowseEntry, workspace: Workspace) => {
    finish({ kind: "change", choice: { action, name: entry.name, workspace } });
  };

  async function reveal(folder: string, frame: Frame) {
    try {
      await openWithSystem(folder);
    } catch (error) {
      state.notice = error instanceof Error ? error.message : "The file manager did not open.";
      frame.redraw();
    }
  }

  function handleConfirmKey(key: Key, entry: BrowseEntry) {
    const letter = getLetter(key);

    if (letter === "y" && entry.workspace !== undefined) {
      change("remove", entry, entry.workspace);
    } else if (letter === "n" || key.name === "escape") {
      state.isConfirming = false;
    }
  }

  function handleDetailsKey(key: Key, entry: BrowseEntry, frame: Frame) {
    const letter = getLetter(key);

    if (["escape", "left", "backspace"].includes(key.name) || letter === "q") {
      state.isOpen = false;
    } else if (letter === "e" && entry.file !== undefined) {
      finish({
        kind: "edit",
        file: entry.file,
        view: { query: state.query, focused: entry.name, isOpen: true },
      });
    } else if (letter === "o" && entry.folder !== undefined) {
      void reveal(entry.folder, frame);
    } else if (letter === "u" && entry.workspace !== undefined && entry.canUpdate) {
      change("update", entry, entry.workspace);
    } else if (letter === "d" && entry.workspace !== undefined) {
      if (options.confirmRemoval) {
        state.isConfirming = true;
      } else {
        change("remove", entry, entry.workspace);
      }
    }
  }

  function handleListKey(key: Key, frame: Frame) {
    const visible = getVisible();
    const page = getListRows(frame, ListHints, state.notice);
    const query = editQuery(key, state.query);
    const cursor = moveCursor(key, state.cursor, visible.length, page);

    if (query !== undefined) {
      state.query = query;
      state.cursor = 0;
    } else if (cursor !== undefined) {
      state.cursor = cursor;
    } else if (isEnter(key)) {
      state.isOpen = visible.length > 0;
    } else if (key.name === "escape" && state.query === "") {
      finish({ kind: "quit" });
    } else if (key.name === "escape") {
      state.query = "";
      state.cursor = 0;
    }
  }

  return {
    keys: (key, frame) => {
      state.notice = undefined;

      if (key.ctrl && key.base === "c") {
        finish({ kind: "quit" });

        return true;
      }

      const focused = getFocused();

      if (state.isOpen && focused && state.isConfirming) {
        handleConfirmKey(key, focused);
      } else if (state.isOpen && focused) {
        handleDetailsKey(key, focused, frame);
      } else {
        handleListKey(key, frame);
      }

      frame.redraw();

      return true;
    },

    view: (frame) => {
      const focused = getFocused();

      if (!state.isOpen || !focused) {
        drawListScreen(frame, {
          title: options.title,
          query: state.query,
          entries: getVisible(),
          cursor: state.cursor,
          hints: ListHints,
          notice: state.notice,
        });

        return;
      }

      const y = drawDetails(frame, drawHeader(frame, options.title) + 1, focused);

      const hints = state.isConfirming
        ? `Remove ${focused.name}? y yes · n no`
        : describeDetailsKeys(focused);

      drawFooter(frame, y + 1, hints, state.notice);
    },
  };
}

function drawDetails(frame: Frame, y: number, entry: BrowseEntry) {
  const { columns } = frame.rect;

  let row = drawLine(frame, y, [
    { value: entry.name, style: Styles.accent },
    { value: entry.status === undefined ? "" : ` ${entry.status}`, style: Styles.status },
  ]);

  if (entry.description !== undefined) {
    for (const line of wrap(entry.description, columns)) {
      row += 1;
      text(frame, 0, row, line);
    }

    row += 1;
  }

  for (const [label, value] of entry.fields) {
    const [first = "", ...rest] = wrap(`${label}: ${value}`, columns);
    row += 1;

    drawLine(frame, row, [
      { value: `${label}:`, style: frame.theme.muted },
      { value: first.slice(label.length + 1) },
    ]);

    for (const line of rest) {
      row += 1;
      text(frame, 0, row, line);
    }
  }

  return row + 1;
}

function describeDetailsKeys(entry: BrowseEntry) {
  const keys = [
    entry.file === undefined ? undefined : `e ${entry.fileLabel}`,
    entry.folder === undefined ? undefined : "o show in file manager",
    entry.workspace !== undefined && entry.canUpdate ? "u update" : undefined,
    entry.workspace === undefined ? undefined : "d remove",
    "esc back",
  ];

  return keys.filter((key) => key !== undefined).join(" · ");
}
