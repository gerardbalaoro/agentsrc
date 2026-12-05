import { runApp, text, truncate, wrap } from "tui";
import type { AppOptions, Frame, Key, StyleInput } from "tui";

import { openInEditor, openWithSystem } from "#util/open.ts";
import type { Workspace } from "#workspace.ts";

/** One entry of `list -i`. */
export interface BrowseEntry {
  name: string;
  /** Set only when something needs attention, such as "Modified". */
  status: string | undefined;
  description: string | undefined;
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

export type BrowseOutcome =
  | { kind: "quit" }
  | { kind: "change"; choice: BrowseChoice }
  | { kind: "edit"; file: string; view: BrowseView };

const StartView: BrowseView = { query: "", focused: undefined, isOpen: false };

/**
 * Rows of the list screen besides the list, the key hints, and a notice: the header, the filter,
 * the description, and the blank rows between them.
 */
const ListChromeRows = 9;
const DescriptionRows = 3;

const Styles = {
  accent: { fg: 6, bold: true },
  status: { fg: 3 },
  notice: { fg: 3 },
} as const satisfies Record<string, StyleInput>;

/**
 * Shows the entries in one full-screen panel until the user quits or chooses a change. The panel
 * closes while an editor runs, so a terminal editor gets the screen, then opens where it was.
 */
export async function browse(
  title: string,
  entries: BrowseEntry[],
  view: BrowseView = StartView
): Promise<BrowseChoice | undefined> {
  const outcome = await showPanel(title, entries, view);

  if (outcome.kind === "quit") {
    return;
  }

  if (outcome.kind === "change") {
    return outcome.choice;
  }

  try {
    await openInEditor(outcome.file);

    return await browse(title, entries, outcome.view);
  } catch (error) {
    const notice = error instanceof Error ? error.message : String(error);

    return await browse(title, entries, { ...outcome.view, notice });
  }
}

async function showPanel(title: string, entries: BrowseEntry[], view: BrowseView) {
  const { promise, resolve } = Promise.withResolvers<BrowseOutcome>();

  const app = runApp(
    createBrowser(title, entries, view, (outcome) => {
      app.stop();
      resolve(outcome);
    })
  );

  return await promise;
}

/**
 * The panel as a `tui` app: a filterable list with the focused entry's description, and a details
 * view with single-key actions. Escape goes back from details, then clears the filter, then quits.
 */
export function createBrowser(
  title: string,
  entries: BrowseEntry[],
  view: BrowseView,
  onDone: (outcome: BrowseOutcome) => void
): Pick<AppOptions, "view" | "keys"> {
  const state = {
    query: view.query,
    isOpen: view.isOpen,
    notice: view.notice,
    cursor: 0,
    listRows: 1,
    isDone: false,
  };

  const getVisible = () =>
    entries.filter((entry) =>
      `${entry.name} ${entry.description ?? ""}`.toLowerCase().includes(state.query.toLowerCase())
    );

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

  async function reveal(folder: string, frame: Frame) {
    try {
      await openWithSystem(folder);
    } catch (error) {
      state.notice = error instanceof Error ? error.message : "The file manager did not open.";
      frame.redraw();
    }
  }

  function handleDetailsKey(key: Key, entry: BrowseEntry, frame: Frame) {
    const letter = key.name === "char" && !key.ctrl && !key.alt ? key.text : "";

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
      finish({
        kind: "change",
        choice: { action: "update", name: entry.name, workspace: entry.workspace },
      });
    } else if (letter === "d" && entry.workspace !== undefined) {
      finish({
        kind: "change",
        choice: { action: "remove", name: entry.name, workspace: entry.workspace },
      });
    }
  }

  function handleListKey(key: Key) {
    const last = Math.max(0, getVisible().length - 1);
    const page = Math.max(1, state.listRows);

    switch (key.name) {
      case "escape": {
        if (state.query === "") {
          finish({ kind: "quit" });
        }

        state.query = "";
        state.cursor = 0;
        break;
      }

      // Before raw mode starts, the terminal turns Enter into a line feed.
      case "enter":
      case "newline": {
        state.isOpen = getFocused() !== undefined;
        break;
      }

      case "up": {
        state.cursor = Math.max(0, state.cursor - 1);
        break;
      }

      case "down": {
        state.cursor = Math.min(last, state.cursor + 1);
        break;
      }

      case "pageup": {
        state.cursor = Math.max(0, state.cursor - page);
        break;
      }

      case "pagedown": {
        state.cursor = Math.min(last, state.cursor + page);
        break;
      }

      case "backspace":
      case "delete": {
        state.query = state.query.slice(0, -1);
        state.cursor = 0;
        break;
      }

      case "char":
      case "paste": {
        const typed = key.ctrl || key.alt ? "" : stripControlCharacters(key.text);

        if (typed !== "") {
          state.query += typed;
          state.cursor = 0;
        }

        break;
      }

      default: {
        break;
      }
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

      if (state.isOpen && focused) {
        handleDetailsKey(key, focused, frame);
      } else {
        handleListKey(key);
      }

      frame.redraw();

      return true;
    },

    view: (frame) => {
      const { columns, rows } = frame.rect;
      const focused = getFocused();

      const header = [
        { value: "agentsrc", style: Styles.accent },
        { value: ` · ${title}`, style: frame.theme.muted },
      ];

      let y = drawLine(frame, 0, header);

      if (state.isOpen && focused) {
        y = drawDetails(frame, y + 1, focused);
        drawFooter(frame, y + 1, describeDetailsKeys(focused), state.notice);

        return;
      }

      const hints = wrap("type to filter · ↑↓ move · enter details · esc quit", columns);
      const notice = state.notice === undefined ? [] : wrap(state.notice, columns);
      state.listRows = Math.max(3, rows - ListChromeRows - hints.length - notice.length);
      const visible = getVisible();
      y = drawFilter(frame, y + 1, state.query, visible.length);
      y = drawList(frame, y + 1, visible, state.cursor, state.listRows);

      // `wrap` gives one empty line for empty text, which would leave a gap.
      const description = focused?.description
        ? wrap(focused.description, columns).slice(0, DescriptionRows)
        : [];

      for (const [index, line] of description.entries()) {
        text(frame, 0, y + 1 + index, line, frame.theme.muted);
      }

      const below = description.length === 0 ? 0 : description.length + 1;
      drawFooter(frame, y + 1 + below, hints.join("\n"), state.notice);
    },
  };
}

interface Segment {
  value: string;
  style?: StyleInput;
}

/** Draws pieces of one line in their own styles, cut to the screen's width. Returns the next row. */
function drawLine(frame: Frame, y: number, segments: Segment[]) {
  let x = 0;

  for (const segment of segments) {
    const room = frame.rect.columns - x;

    if (room <= 0) {
      break;
    }

    const value = truncate(segment.value, room, "…");
    x = text(frame, x, y, value, segment.style);
  }

  return y + 1;
}

function drawFilter(frame: Frame, y: number, query: string, count: number) {
  if (query === "") {
    return drawLine(frame, y, [
      { value: "Filter: type a name or a word of its description", style: frame.theme.muted },
    ]);
  }

  return drawLine(frame, y, [
    { value: "Filter: " },
    { value: query, style: Styles.accent },
    { value: ` · ${count} ${count === 1 ? "match" : "matches"}`, style: frame.theme.muted },
  ]);
}

/**
 * The rows around the focused entry, each cut to fit with its status at the right, at most
 * `height` of them. Returns the row after the list.
 */
function drawList(frame: Frame, y: number, entries: BrowseEntry[], cursor: number, height: number) {
  const { columns } = frame.rect;

  if (entries.length === 0) {
    return drawLine(frame, y, [{ value: "Nothing matches.", style: frame.theme.muted }]);
  }

  const start = Math.min(
    Math.max(0, cursor - Math.floor(height / 2)),
    Math.max(0, entries.length - height)
  );

  const shown = entries.slice(start, start + height);

  for (const [offset, entry] of shown.entries()) {
    const isFocused = start + offset === cursor;
    const status = entry.status === undefined ? "" : ` ${entry.status}`;
    const room = Math.max(1, columns - status.length);
    const name = truncate(`${isFocused ? "› " : "  "}${entry.name}`, room, "…");
    text(frame, 0, y + offset, name, isFocused ? Styles.accent : undefined);

    if (status !== "" && columns > status.length + 3) {
      text(frame, columns - status.length, y + offset, status, Styles.status);
    }
  }

  return y + shown.length;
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

/** The key hints, wrapped to the width, then a notice such as an action that failed. */
function drawFooter(frame: Frame, y: number, hints: string, notice: string | undefined) {
  const lines = wrap(hints, frame.rect.columns);

  for (const [index, line] of lines.entries()) {
    text(frame, 0, y + index, line, frame.theme.muted);
  }

  const notices = notice ? wrap(notice, frame.rect.columns) : [];

  for (const [index, line] of notices.entries()) {
    text(frame, 0, y + lines.length + index, line, Styles.notice);
  }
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

/** Typed text without control characters, which a filter cannot match. */
function stripControlCharacters(input: string) {
  return [...input].filter((char) => char >= " " && char !== "\u007F").join("");
}
