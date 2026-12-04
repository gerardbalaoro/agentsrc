import { expect, test } from "bun:test";
import path from "node:path";

import { Pi } from "#harness/adapters/pi/index.ts";
import { createServer } from "#mcp/entry.ts";
import type { Scope } from "#scope.ts";
import { createTempDir, readFileText, writeFiles } from "#test/support/temp.ts";

test("env keeps references and escapes literal $ and a leading !", () => {
  const server = createServer("db", {
    args: ["./db.js"],
    command: "node",
    env: { CMD: "!not-a-command", PRICE: "$5", TOKEN: "${TOKEN}" },
  });

  expect(Pi.mcp.render(server)).toEqual({
    args: ["./db.js"],
    command: "node",
    env: { CMD: "$!not-a-command", PRICE: "$$5", TOKEN: "${TOKEN}" },
  });
});

test("a remote server keeps text around a header reference", () => {
  const server = createServer("linear", {
    headers: { Authorization: "Bearer ${LINEAR_TOKEN}" },
    url: "https://mcp.linear.app/mcp",
  });

  expect(Pi.mcp.render(server)).toEqual({
    headers: { Authorization: "Bearer ${LINEAR_TOKEN}" },
    url: "https://mcp.linear.app/mcp",
  });
});

test.each([
  ["a reference in args", { args: ["--key=${KEY}"], command: "x" }],
  ["a reference in the url", { url: "https://${HOST}/mcp" }],
  ["an SSE server", { transport: "sse" as const, url: "https://x.test/sse" }],
])("%s cannot be expressed and names the server", (_case, entry) => {
  expect(() => Pi.mcp.render(createServer("svc", entry))).toThrow(
    "pi cannot express the MCP server svc"
  );
});

test("add writes .pi/mcp.json, and an import reads Pi's references and escapes back", async () => {
  const root = await createTempDir();
  const scope: Scope = { kind: "project", root };
  await writeFiles(root, {
    ".pi/mcp.json": `{ "mcpServers": { "mine": { "command": "mine" } } }\n`,
  });

  const file = await Pi.mcp.add(
    scope,
    createServer("db", { command: "node", env: { A: "$${x}", B: "${B}" } })
  );

  const stored = await Pi.mcp.find(scope, "db");

  expect(file).toBe(path.join(root, ".pi", "mcp.json"));
  expect(JSON.parse(await readFileText(root, ".pi/mcp.json")).mcpServers.mine).toEqual({
    command: "mine",
  });
  expect(stored && Pi.mcp.import(stored)).toEqual({
    args: undefined,
    command: "node",
    env: { A: "$${x}", B: "${B}" },
  });
  expect(
    Pi.mcp.import({ config: { command: "x", env: { K: "$KEY", L: "$!x" } }, name: "s" })
  ).toEqual({ args: undefined, command: "x", env: { K: "${KEY}", L: "!x" } });
});
