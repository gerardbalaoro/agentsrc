import { afterEach, expect, test } from "bun:test";
import path from "node:path";

import { OhMyPi } from "#harness/adapters/oh-my-pi/index.ts";
import { createServer } from "#mcp/entry.ts";
import type { Scope } from "#scope.ts";
import { createTempDir } from "#test/support/temp.ts";

const Saved = { ...process.env };

afterEach(() => {
  process.env = { ...Saved };
});

test("references are kept in every field, and a remote server carries its transport", () => {
  const stdio = createServer("db", {
    args: ["--key=${KEY}"],
    command: "node",
    env: { TOKEN: "${TOKEN}" },
  });

  const sse = createServer("b", { headers: { A: "x" }, transport: "sse", url: "https://b.test" });

  expect(OhMyPi.mcp.render(stdio)).toEqual({
    args: ["--key=${KEY}"],
    command: "node",
    env: { TOKEN: "${TOKEN}" },
  });
  expect(OhMyPi.mcp.render(sse)).toEqual({
    headers: { A: "x" },
    type: "sse",
    url: "https://b.test",
  });
});

test.each([
  ["a literal ${", { args: ["$${NOT_A_REF}"], command: "x" }],
  ["an env value that starts with !", { command: "x", env: { A: "!echo" } }],
])("%s cannot be expressed and names the server", (_case, entry) => {
  expect(() => OhMyPi.mcp.render(createServer("svc", entry))).toThrow(
    "oh-my-pi cannot express the MCP server svc"
  );
});

test("global servers go to the active profile's agent directory", async () => {
  const home = await createTempDir();
  process.env.PI_CODING_AGENT_DIR = path.join(home, "custom");
  const global: Scope = { kind: "global", root: home };

  expect(OhMyPi.mcp.location(global)).toBe(path.join(home, "custom", "mcp.json"));

  process.env.OMP_PROFILE = "work";

  expect(OhMyPi.mcp.location(global)).toEndWith(
    path.join(".omp", "profiles", "work", "agent", "mcp.json")
  );
});

test("an import keeps references, maps sse, and rejects defaults", () => {
  expect(
    OhMyPi.mcp.import({ config: { type: "sse", url: "https://${HOST}/sse" }, name: "a" })
  ).toEqual({ headers: {}, transport: "sse", url: "https://${HOST}/sse" });
  expect(() =>
    OhMyPi.mcp.import({ config: { command: "x", env: { A: "${A:-b}" } }, name: "c" })
  ).toThrow("Default values");
});
