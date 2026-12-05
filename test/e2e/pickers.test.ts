import { beforeAll, expect, test } from "bun:test";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";

import { buildCli, createSandbox } from "#test/support/cli.ts";
import type { Sandbox } from "#test/support/cli.ts";
import { readFileText, writeFiles } from "#test/support/temp.ts";

beforeAll(buildCli);

const Entry = path.resolve(import.meta.dirname, "../../dist/index.js");
const TerminalTest = test.skipIf(process.platform === "win32");
const Enter = "\r";
const Escape = "\u001B";
const Up = "\u001B[A";
const EnterAlternateScreen = "\u001B[?1049h";
const LeaveAlternateScreen = "\u001B[?1049l";
const ClearScreen = "\u001B[2J";

const Manifest = [
  'agents = ["claude-code"]',
  "[skills]",
  'alpha = "../vendor/alpha"',
  'beta = "../vendor/beta"',
  "[mcp.db]",
  'command = "db"',
  "[mcp.docs]",
  'command = "docs"',
  "",
].join("\n");

TerminalTest("skills remove -i removes only the chosen skill after confirmation", async () => {
  const sandbox = await createProject();

  const result = await drive(
    sandbox,
    ["skills", "remove", "-i"],
    [
      ["Which skills", "beta"],
      ["Test beta", "\t"],
      ["◼", Enter],
      ["Remove beta?", "y"],
    ]
  );

  expect(result.code, result.output).toBe(0);
  const manifest = await readFileText(sandbox.project, ".agents/agents.toml");
  expect(manifest).toContain("alpha =");
  expect(manifest).not.toContain("beta =");
});

TerminalTest("skills remove with no names asks in a terminal and declining keeps it", async () => {
  const sandbox = await createProject();

  const result = await drive(
    sandbox,
    ["skills", "remove"],
    [
      ["Which skills", "alpha"],
      ["Test alpha", "\t"],
      ["◼", Enter],
      ["Remove alpha?", "n"],
    ]
  );

  expect(result.code, result.output).toBe(0);
  expect(result.output).toContain("Nothing removed.");
  expect(await readFileText(sandbox.project, ".agents/agents.toml")).toContain("alpha =");
});

TerminalTest("mcp remove -i removes the chosen server", async () => {
  const sandbox = await createProject();

  const result = await drive(
    sandbox,
    ["mcp", "remove", "-i"],
    [
      ["Which MCP servers", "docs"],
      ["docs", "\t"],
      ["◼", Enter],
      ["Remove docs?", "y"],
    ]
  );

  expect(result.code, result.output).toBe(0);
  const manifest = await readFileText(sandbox.project, ".agents/agents.toml");
  expect(manifest).toContain("[mcp.db]");
  expect(manifest).not.toContain("[mcp.docs]");
});

TerminalTest("skills list -i shows a skill's description and can remove it", async () => {
  const sandbox = await createProject();

  const result = await drive(
    sandbox,
    ["skills", "list", "-i"],
    [
      ["Which skill", "beta"],
      ["Test beta", Enter],
      ["What do you want to do with beta?", Up],
      ["Back to the list", Up],
      ["Remove", Enter],
      ["Remove beta?", "y"],
    ]
  );

  expect(result.code, result.output).toBe(0);
  expect(result.output).toContain("Path: .agents/skills/beta");
  // The removal runs back on the normal screen, so its result stays in the scrollback.
  const confirm = result.raw.indexOf("Remove beta?");
  expect(result.raw.lastIndexOf(LeaveAlternateScreen)).toBeLessThan(confirm);
  expect(await readFileText(sandbox.project, ".agents/agents.toml")).not.toContain("beta =");
});

TerminalTest("going back to the list clears the previous details", async () => {
  const sandbox = await createProject();

  const result = await drive(
    sandbox,
    ["skills", "list", "-i"],
    [
      ["Which skill", Enter],
      // The actions start on the first one; Up wraps around to the last, "Back to the list".
      ["What do you want to do with alpha?", Up],
      ["Back to the list", Enter],
      ["Which skill", Escape],
    ]
  );

  expect(result.code, result.output).toBe(0);
  const rounds = result.raw.split(ClearScreen).slice(1).map(stripVTControlCharacters);
  expect(rounds).toHaveLength(2);
  expect(rounds.map((round) => round.split(/\r?\n/u)[0])).toEqual([
    "┌   agentsrc   Project skills",
    "┌   agentsrc   Project skills",
  ]);
  expect(rounds[1]).not.toContain("Path:");
});

TerminalTest("skills list -i leaves the alternate screen on Escape", async () => {
  const sandbox = await createProject();
  const result = await drive(sandbox, ["skills", "list", "-i"], [["Which skill", Escape]]);

  expect(result.code, result.output).toBe(0);
  expect(result.raw.indexOf(EnterAlternateScreen)).toBeGreaterThanOrEqual(0);
  expect(result.raw.lastIndexOf(LeaveAlternateScreen)).toBeGreaterThan(
    result.raw.lastIndexOf(EnterAlternateScreen)
  );
  expect(await readFileText(sandbox.project, ".agents/agents.toml")).toBe(Manifest);
});

TerminalTest("a dumb terminal gets a usage error instead of a list", async () => {
  const sandbox = await createProject();

  const results = await Promise.all([
    drive(sandbox, ["skills", "list", "-i"], [], { TERM: "dumb" }),
    drive(sandbox, ["skills", "remove"], [], { TERM: "dumb" }),
  ]);

  expect(results.map(({ code }) => code)).toEqual([2, 2]);
  expect(await readFileText(sandbox.project, ".agents/agents.toml")).toBe(Manifest);
});

test("interactive commands fail with a usage error without a terminal", async () => {
  const sandbox = await createProject();

  const results = await Promise.all([
    sandbox.agents(["skills", "list", "-i"]),
    sandbox.agents(["skills", "remove"]),
    sandbox.agents(["mcp", "update", "-i"]),
    sandbox.agents(["skills", "remove", "alpha", "-i"]),
  ]);

  expect(results.map(({ code }) => code)).toEqual([2, 2, 2, 2]);
  expect(await readFileText(sandbox.project, ".agents/agents.toml")).toBe(Manifest);
});

async function createProject() {
  const sandbox = await createSandbox();
  await writeFiles(sandbox.project, {
    ".agents/agents.toml": Manifest,
    "vendor/alpha/SKILL.md": "---\nname: alpha\ndescription: Test alpha\n---\nAlpha\n",
    "vendor/beta/SKILL.md": "---\nname: beta\ndescription: Test beta\n---\nBeta\n",
  });
  const synced = await sandbox.agents(["sync"]);
  expect(synced.code).toBe(0);

  return sandbox;
}

/** Runs the CLI in a terminal. Each answer is typed once its prompt text appears. */
async function drive(
  sandbox: Sandbox,
  args: string[],
  answers: readonly (readonly [string, string])[],
  env: Record<string, string> = {}
) {
  const executable = process.env.ARC_TEST_EXECUTABLE;
  const command = executable ? [path.resolve(executable)] : ["node", Entry];
  const decoder = new TextDecoder();
  const pending = [...answers];
  let output = "";
  let offset = 0;

  const child = Bun.spawn([...command, ...args], {
    cwd: sandbox.project,
    env: { HOME: sandbox.home, PATH: process.env.PATH, TERM: "xterm", ...env },
    terminal: {
      cols: 100,
      rows: 30,
      data(terminal, bytes) {
        output += decoder.decode(bytes, { stream: true });
        const [next] = pending;

        if (next && stripVTControlCharacters(output.slice(offset)).includes(next[0])) {
          offset = output.length;
          pending.shift();
          terminal.write(next[1]);
        }
      },
    },
    timeout: 10_000,
    killSignal: "SIGKILL",
  });

  const code = await child.exited;
  child.terminal?.close();
  expect(pending, stripVTControlCharacters(output)).toHaveLength(0);

  return { code, output: stripVTControlCharacters(output), raw: output };
}
