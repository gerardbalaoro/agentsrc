import { expect, test } from "bun:test";

import { createTestApp } from "tui";

import { createBrowser } from "#browse.ts";
import type { BrowseEntry, BrowseOutcome, BrowseView } from "#browse.ts";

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

test("a line feed opens details like Enter and never joins the filter", () => {
  const { app } = open(Start);

  app.input("\n");
  expect(app.screen()).toContain("Path: .agents/skills/alpha");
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
    "agentsrc · Project skills",
    "",
    "Filter: zz · 0 matches",
    "",
    "Nothing matches.",
    "",
    "type to filter · ↑↓ move · enter details · esc quit",
  ]);
});

function open(view: BrowseView, options: { entries?: BrowseEntry[]; columns?: number } = {}) {
  const outcomes: BrowseOutcome[] = [];

  const app = createTestApp({
    ...createBrowser("Project skills", options.entries ?? Entries, view, (outcome) => {
      outcomes.push(outcome);
    }),
    columns: options.columns ?? 80,
    rows: 24,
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

function trimBottom(lines: string[]) {
  const last = lines.findLastIndex((line) => line !== "");

  return lines.slice(0, last + 1);
}
