import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { hostname } from "node:os";
import path from "node:path";

import { withLocalLock } from "#local/git.ts";
import { git } from "#test/conformance/source-fixture.ts";
import { createTempDir, readFileText, writeFiles } from "#test/support/temp.ts";

/** A Git work tree and a local scope in it. */
async function createScope() {
  const repository = await createTempDir();
  await git(repository, ["init", "--quiet"]);

  return { kind: "project", local: { repository }, root: repository } as const;
}

/** The ID of a process that has exited. */
function getExitedPid() {
  const child = spawnSync(process.execPath, ["--version"]);

  return child.pid;
}

test("a lock left by an exited run is broken, and the lock is gone after the step", async () => {
  const scope = await createScope();
  const lock = path.join(scope.root, ".git/agentsrc/local.lock");
  const stale = { host: hostname(), pid: getExitedPid(), token: "stale" };
  await writeFiles(scope.root, { ".git/agentsrc/local.lock": JSON.stringify(stale) });

  const held = await withLocalLock(scope, async () => {
    const text = await readFileText(scope.root, ".git/agentsrc/local.lock");

    return JSON.parse(text);
  });

  expect(held).toMatchObject({ host: hostname(), pid: process.pid });
  await expect(Bun.file(lock).exists()).resolves.toBe(false);
});

test("steps of one run that nest share the lock instead of waiting for themselves", async () => {
  const scope = await createScope();
  const readHolder = async () => await readFileText(scope.root, ".git/agentsrc/local.lock");

  const holders = await withLocalLock(scope, async () => {
    const outer = await readHolder();
    const inner = await withLocalLock(scope, readHolder);

    return [outer, inner];
  });

  expect(holders[1]).toBe(holders[0]);
});

test("concurrent steps run one at a time", async () => {
  const scope = await createScope();
  let active = 0;
  let most = 0;

  const step = async () => {
    active += 1;
    most = Math.max(most, active);
    await Bun.sleep(20);
    active -= 1;
  };

  await Promise.all([1, 2, 3].map(() => withLocalLock(scope, step)));

  expect(most).toBe(1);
});
