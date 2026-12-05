import { expect, test } from "bun:test";

import { createTestApp } from "tui";

import { createBrowser } from "#interactive/browse.ts";
import type { BrowseEntry, BrowseOutcome, BrowseView } from "#interactive/browse.ts";
import { createTempDir } from "#test/support/temp.ts";
import { loadWorkspace } from "#workspace.ts";

const Entries: BrowseEntry[] = [
  createEntry("alpha", "Formats release notes"),
  createEntry("beta", "Reviews pull requests"),
];

const Start: BrowseView = { query: "", focused: undefined, isOpen: false };

test("typing filters by description, and Enter shows the focused entry's details", () => {
  const { app } = open(Start);

  expect(app.screen()).toContain("› alpha");
  app.type("pull");
  expect(app.screen()).toContain("Filter: pull · 1 match");
  expect(app.screen().join("\n")).not.toContain("alpha");
  app.press("enter");
  expect(app.screen()).toContain("Path: .agents/skills/beta");
  expect(app.screen()).toContain("Reviews pull requests");
});

test("Escape goes back from details, clears the filter, then quits", () => {
  const { app, outcomes } = open({ query: "beta", focused: "beta", isOpen: true });

  expect(app.screen().join("\n")).toContain("esc back");
  app.press("escape");
  expect(app.screen()).toContain("Filter: beta · 1 match");
  app.press("escape");
  expect(app.screen()).toContain("› alpha");
  expect(outcomes).toEqual([]);
  app.press("escape");
  expect(outcomes).toEqual([{ kind: "quit" }]);
});

test("details of an entry that an edit removed show the list instead", () => {
  const { app } = open({ query: "", focused: "gone", isOpen: true });

  expect(app.screen()).toContain("› alpha");
  expect(app.screen().join("\n")).not.toContain("esc back");
});

test("the editor action ends the panel and keeps where the user was", () => {
  const { app, outcomes } = open({ query: "", focused: "beta", isOpen: true });

  app.press("e");
  expect(outcomes).toEqual([
    {
      kind: "edit",
      file: ".agents/skills/beta/SKILL.md",
      view: { query: "", focused: "beta", isOpen: true },
    },
  ]);
});

test("a removal waits for y, and n keeps the entry", async () => {
  const workspace = await createWorkspace();
  const entries = [{ ...createEntry("beta", "Reviews pull requests"), workspace }];
  const { app, outcomes } = open({ query: "", focused: "beta", isOpen: true }, { entries });

  app.press("d");
  expect(app.screen()).toContain("Remove beta? y yes · n no");
  app.press("n");
  expect(app.screen().join("\n")).toContain("d remove");
  expect(outcomes).toEqual([]);
  app.press("d");
  app.press("y");
  expect(outcomes).toEqual([
    { kind: "change", choice: { action: "remove", name: "beta", workspace } },
  ]);
});

test("without confirmation, d removes at once", async () => {
  const workspace = await createWorkspace();
  const entries = [{ ...createEntry("beta", "Reviews pull requests"), workspace }];

  const { app, outcomes } = open(
    { query: "", focused: "beta", isOpen: true },
    { entries, confirmRemoval: false }
  );

  app.press("d");
  expect(outcomes).toEqual([
    { kind: "change", choice: { action: "remove", name: "beta", workspace } },
  ]);
});

test("an untracked entry offers no update or removal", () => {
  const { app, outcomes } = open({ query: "", focused: "alpha", isOpen: true });

  expect(app.screen().join("\n")).not.toContain("d remove");
  app.press("d");
  app.press("u");
  expect(outcomes).toEqual([]);
});

test("a narrow screen cuts names and wraps descriptions and key hints", () => {
  const entries = [
    {
      ...createEntry("a-skill-with-a-very-long-name", "One two three four five six seven"),
      status: "Modified",
    },
  ];

  const { app } = open(Start, { entries, columns: 20 });
  const screen = app.screen();

  expect(screen.every((line) => line.length <= 20)).toBe(true);
  expect(screen).toContain("› a-skill-… Modified");
  expect(screen).toContain("One two three four");
  expect(screen).toContain("five six seven");
  app.press("enter");
  expect(app.screen().every((line) => line.length <= 20)).toBe(true);
});

test("a filter that matches nothing says so", () => {
  const { app } = open(Start);

  app.type("zz");
  expect(trimBottom(app.screen())).toEqual([
    "agentsrc · Project Skills",
    "",
    "Filter: zz · 0 matches",
    "",
    "Nothing matches.",
    "",
    "type to filter · ↑↓ move · enter details · esc quit",
  ]);
});

test("details of an entry with an empty description leave no gap", () => {
  const entries = [createEntry("alpha", "")];
  const { app } = open({ query: "", focused: "alpha", isOpen: true }, { entries });

  expect(trimBottom(app.screen())).toEqual([
    "agentsrc · Project Skills",
    "",
    "alpha",
    "",
    "Path: .agents/skills/alpha",
    "",
    "e edit · o show in file manager · esc back",
  ]);
});

test("a long description stops above the key hints", () => {
  const entries = [createEntry("alpha", "word ".repeat(200))];
  const { app } = open({ query: "", focused: "alpha", isOpen: true }, { entries, rows: 8 });

  expect(app.screen()).toEqual([
    "agentsrc · Project Skills",
    "",
    "alpha",
    "",
    "word word word word word word word word word word word word word word word word",
    "word word word word word word word word word word word word word word word word",
    "",
    "e edit · o show in file manager · esc back",
  ]);
});

function open(
  view: BrowseView,
  options: {
    entries?: BrowseEntry[];
    columns?: number;
    rows?: number;
    confirmRemoval?: boolean;
  } = {}
) {
  const outcomes: BrowseOutcome[] = [];

  const browser = createBrowser(
    {
      title: "Project Skills",
      entries: options.entries ?? Entries,
      reload: () => Promise.resolve(options.entries ?? Entries),
      confirmRemoval: options.confirmRemoval ?? true,
    },
    view,
    (outcome) => {
      outcomes.push(outcome);
    }
  );

  const app = createTestApp({
    ...browser,
    columns: options.columns ?? 80,
    rows: options.rows ?? 24,
  });

  return { app, outcomes };
}

function createEntry(name: string, description: string): BrowseEntry {
  return {
    name,
    status: undefined,
    description,
    fields: [["Path", `.agents/skills/${name}`]],
    file: `.agents/skills/${name}/SKILL.md`,
    fileLabel: "edit",
    folder: `.agents/skills/${name}`,
    workspace: undefined,
    canUpdate: true,
  };
}

/** An empty project, for an entry that a manifest declares. */
async function createWorkspace() {
  const flags = { dryRun: false, frozen: false, global: false, local: false, yes: true };

  return await loadWorkspace({ ...flags, agents: undefined }, await createTempDir());
}

function trimBottom(lines: string[]) {
  const last = lines.findLastIndex((line) => line !== "");

  return lines.slice(0, last + 1);
}
