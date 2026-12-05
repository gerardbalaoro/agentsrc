import { Box, render, Text, useApp, useInput, useWindowSize } from "ink";
import { useState } from "react";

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

type Outcome =
  | { kind: "quit" }
  | { kind: "change"; choice: BrowseChoice }
  | { kind: "edit"; file: string; view: BrowseView };

const QuitOutcome: Outcome = { kind: "quit" };
const StartView: BrowseView = { query: "", focused: undefined, isOpen: false };

/** Rows that the header, filter, description, and footer take besides the list. */
const ChromeRows = 9;
const DescriptionRows = 3;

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
  // The panel reports how it ended before it exits; closing it any other way is quitting.
  const ended = { outcome: QuitOutcome };

  const app = render(
    <Browser
      title={title}
      entries={entries}
      view={view}
      onDone={(outcome) => {
        ended.outcome = outcome;
      }}
    />,
    { alternateScreen: true, exitOnCtrlC: false, patchConsole: false }
  );

  try {
    await app.waitUntilExit();
  } finally {
    app.unmount();
  }

  return ended.outcome;
}

interface BrowserProps {
  title: string;
  entries: BrowseEntry[];
  view: BrowseView;
  onDone: (outcome: Outcome) => void;
}

export function Browser({ title, entries, view, onDone }: BrowserProps) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [query, setQuery] = useState(view.query);
  const [isOpen, setOpen] = useState(view.isOpen);
  const [notice, setNotice] = useState(view.notice);

  const visible = entries.filter((entry) =>
    `${entry.name} ${entry.description ?? ""}`.toLowerCase().includes(query.toLowerCase())
  );

  const [cursor, setCursor] = useState(() =>
    Math.max(
      0,
      visible.findIndex((entry) => entry.name === view.focused)
    )
  );

  const index = Math.min(cursor, Math.max(0, visible.length - 1));
  const focused = visible[index];

  const finish = (outcome: Outcome) => {
    onDone(outcome);
    exit();
  };

  useInput((input, key) => {
    setNotice(undefined);

    if (key.ctrl && input === "c") {
      finish({ kind: "quit" });

      return;
    }

    if (isOpen && focused) {
      handleDetailsKey(input, key.escape || key.leftArrow || key.backspace);

      return;
    }

    handleListKey(input, key);
  });

  function handleDetailsKey(input: string, isBack: boolean) {
    if (!focused) {
      return;
    }

    if (isBack || input === "q") {
      setOpen(false);
    } else if (input === "e" && focused.file !== undefined) {
      finish({
        kind: "edit",
        file: focused.file,
        view: { query, focused: focused.name, isOpen: true },
      });
    } else if (input === "o" && focused.folder !== undefined) {
      void reveal(focused.folder);
    } else if (input === "u" && focused.workspace !== undefined && focused.canUpdate) {
      finish({
        kind: "change",
        choice: { action: "update", name: focused.name, workspace: focused.workspace },
      });
    } else if (input === "d" && focused.workspace !== undefined) {
      finish({
        kind: "change",
        choice: { action: "remove", name: focused.name, workspace: focused.workspace },
      });
    }
  }

  async function reveal(folder: string) {
    try {
      await openWithSystem(folder);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The file manager did not open.");
    }
  }

  function handleListKey(input: string, key: Parameters<Parameters<typeof useInput>[0]>[1]) {
    const page = Math.max(1, rows - ChromeRows);

    if (key.escape) {
      if (query === "") {
        finish({ kind: "quit" });
      } else {
        setQuery("");
        setCursor(0);
      }
    } else if (key.return || input === "\n") {
      // Before raw mode starts, the terminal turns Enter into a line feed.
      setOpen(focused !== undefined);
    } else if (key.upArrow) {
      setCursor(Math.max(0, index - 1));
    } else if (key.downArrow) {
      setCursor(Math.min(visible.length - 1, index + 1));
    } else if (key.pageUp) {
      setCursor(Math.max(0, index - page));
    } else if (key.pageDown) {
      setCursor(Math.min(visible.length - 1, index + page));
    } else if (key.backspace || key.delete) {
      setQuery(query.slice(0, -1));
      setCursor(0);
    } else if (!key.ctrl && !key.meta && !key.tab) {
      const typed = stripControlCharacters(input);

      if (typed !== "") {
        setQuery(`${query}${typed}`);
        setCursor(0);
      }
    }
  }

  return (
    <Box flexDirection="column" width={columns}>
      <Text wrap="truncate-end">
        <Text bold color="cyan">
          agentsrc
        </Text>
        <Text dimColor> · {title}</Text>
      </Text>
      <Text> </Text>
      {isOpen && focused ? (
        <Details entry={focused} />
      ) : (
        <List
          entries={visible}
          index={index}
          query={query}
          height={Math.max(3, rows - ChromeRows)}
        />
      )}
      {notice === undefined ? null : (
        <Text color="yellow" wrap="wrap">
          {notice}
        </Text>
      )}
      <Text> </Text>
      <Text dimColor wrap="wrap">
        {isOpen && focused
          ? describeDetailsKeys(focused)
          : "type to filter · ↑↓ move · enter details · esc quit"}
      </Text>
    </Box>
  );
}

interface ListProps {
  entries: BrowseEntry[];
  index: number;
  query: string;
  height: number;
}

function List({ entries, index, query, height }: ListProps) {
  const start = Math.min(
    Math.max(0, index - Math.floor(height / 2)),
    Math.max(0, entries.length - height)
  );

  const shown = entries.slice(start, start + height);
  const focused = entries[index];

  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        {query === "" ? (
          <Text dimColor>Filter: type a name or a word of its description</Text>
        ) : (
          <Text>
            Filter: <Text color="cyan">{query}</Text>
            <Text dimColor>
              {" "}
              · {entries.length} {entries.length === 1 ? "match" : "matches"}
            </Text>
          </Text>
        )}
      </Text>
      <Text> </Text>
      {shown.length === 0 ? <Text dimColor>Nothing matches.</Text> : null}
      {shown.map((entry) => {
        const isFocused = entry === focused;

        return (
          <Box key={entry.name}>
            <Box flexGrow={1} flexShrink={1}>
              <Text color={isFocused ? "cyan" : undefined} bold={isFocused} wrap="truncate-end">
                {isFocused ? "› " : "  "}
                {entry.name}
              </Text>
            </Box>
            {entry.status === undefined ? null : (
              <Box flexShrink={0} marginLeft={1}>
                <Text color="yellow">{entry.status}</Text>
              </Box>
            )}
          </Box>
        );
      })}
      <Text> </Text>
      <Box height={DescriptionRows} overflow="hidden">
        <Text dimColor wrap="wrap">
          {focused?.description ?? ""}
        </Text>
      </Box>
    </Box>
  );
}

function Details({ entry }: { entry: BrowseEntry }) {
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold color="cyan">
          {entry.name}
        </Text>
        {entry.status === undefined ? null : <Text color="yellow"> {entry.status}</Text>}
      </Text>
      {entry.description === undefined ? null : (
        <Box marginTop={1}>
          <Text wrap="wrap">{entry.description}</Text>
        </Box>
      )}
      <Box flexDirection="column" marginTop={1}>
        {entry.fields.map(([label, value]) => (
          <Text key={label} wrap="wrap">
            <Text dimColor>{label}:</Text> {value}
          </Text>
        ))}
      </Box>
    </Box>
  );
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
