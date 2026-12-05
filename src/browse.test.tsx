import { expect, test } from "bun:test";

import { render } from "ink-testing-library";

import { Browser } from "#browse.tsx";
import type { BrowseEntry, BrowseView } from "#browse.tsx";

const Entries: BrowseEntry[] = [
  createEntry("alpha", "Formats release notes"),
  createEntry("beta", "Reviews pull requests"),
];

const Start: BrowseView = { query: "", focused: undefined, isOpen: false };

async function waitFor(check: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) {
      return;
    }

    // React and Ink flush input asynchronously.
    // oxlint-disable-next-line no-await-in-loop
    await Bun.sleep(10);
  }

  expect(check()).toBe(true);
}

test("typing filters by description, and Enter shows the focused entry's details", async () => {
  const app = render(
    <Browser title="Project skills" entries={Entries} view={Start} onDone={() => {}} />
  );

  try {
    await waitFor(() => app.lastFrame()?.includes("› alpha") ?? false);
    app.stdin.write("pull");
    await waitFor(() => app.lastFrame()?.includes("1 match") ?? false);
    expect(app.lastFrame()).not.toContain("alpha");
    app.stdin.write("\r");
    await waitFor(() => app.lastFrame()?.includes("Path: .agents/skills/beta") ?? false);
    expect(app.lastFrame()).toContain("Reviews pull requests");
  } finally {
    app.unmount();
  }
});

test("a line feed opens details like Enter and never joins the filter", async () => {
  const app = render(
    <Browser title="Project skills" entries={Entries} view={Start} onDone={() => {}} />
  );

  try {
    await waitFor(() => app.lastFrame()?.includes("› alpha") ?? false);
    app.stdin.write("\n");
    await waitFor(() => app.lastFrame()?.includes("Path: .agents/skills/alpha") ?? false);
  } finally {
    app.unmount();
  }
});

test("Escape goes back from details, clears the filter, then quits", async () => {
  const outcomes: string[] = [];

  const app = render(
    <Browser
      title="Project skills"
      entries={Entries}
      view={{ query: "beta", focused: "beta", isOpen: true }}
      onDone={(outcome) => {
        outcomes.push(outcome.kind);
      }}
    />
  );

  try {
    await waitFor(() => app.lastFrame()?.includes("esc back") ?? false);
    app.stdin.write("\u001B");
    await waitFor(() => app.lastFrame()?.includes("Filter: beta") ?? false);
    app.stdin.write("\u001B");
    await waitFor(() => app.lastFrame()?.includes("› alpha") ?? false);
    expect(outcomes).toEqual([]);
    app.stdin.write("\u001B");
    await waitFor(() => outcomes.length === 1);
    expect(outcomes).toEqual(["quit"]);
  } finally {
    app.unmount();
  }
});

test("the editor action closes the panel and keeps where the user was", async () => {
  const outcomes: unknown[] = [];

  const app = render(
    <Browser
      title="Project skills"
      entries={Entries}
      view={{ query: "", focused: "beta", isOpen: true }}
      onDone={(outcome) => {
        outcomes.push(outcome);
      }}
    />
  );

  try {
    await waitFor(() => app.lastFrame()?.includes("e edit") ?? false);
    app.stdin.write("e");
    await waitFor(() => outcomes.length === 1);
    expect(outcomes).toEqual([
      {
        kind: "edit",
        file: ".agents/skills/beta/SKILL.md",
        view: { query: "", focused: "beta", isOpen: true },
      },
    ]);
  } finally {
    app.unmount();
  }
});

test("an untracked entry offers no update or removal", async () => {
  const outcomes: unknown[] = [];

  const app = render(
    <Browser
      title="Project skills"
      entries={Entries}
      view={{ query: "", focused: "alpha", isOpen: true }}
      onDone={(outcome) => {
        outcomes.push(outcome);
      }}
    />
  );

  try {
    await waitFor(() => app.lastFrame()?.includes("esc back") ?? false);
    expect(app.lastFrame()).not.toContain("d remove");
    app.stdin.write("d");
    app.stdin.write("u");
    await Bun.sleep(50);
    expect(outcomes).toEqual([]);
  } finally {
    app.unmount();
  }
});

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
