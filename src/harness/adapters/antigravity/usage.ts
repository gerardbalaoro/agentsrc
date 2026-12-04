import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { z } from "zod";

import type { Snapshot, UsageSource, Window } from "#usage/model.ts";

const Run = promisify(execFile);

const BucketSchema = z.object({
  id: z.string(),
  window: z.string(),
  remaining_fraction: z.number().finite().min(0).max(1),
  reset_time: z.string().datetime({ offset: true }).nullish(),
});

const OutputSchema = z.object({
  status: z.string(),
  command: z.object({
    data: z.object({
      groups: z.array(z.object({ name: z.string(), buckets: z.array(BucketSchema) })),
    }),
  }),
});

/** Reads quota through `agy usage --json`. The CLI holds the login, so agentsrc sees no token. */
export function createAntigravityUsage(
  readOutput: () => Promise<string | null> = runUsage
): UsageSource {
  return {
    provider: "antigravity",
    aliases: ["agy"],
    async connect() {
      const text = await readOutput();

      if (text === null) {
        return null;
      }

      // One run of `agy` returns every limit, so the snapshot is read here.
      const snapshot = parseUsage(text);

      return { read: () => Promise.resolve(snapshot) };
    },
  };
}

/** The output of `agy usage --json`, or nothing when `agy` is not installed. */
async function runUsage() {
  try {
    const result = await Run("agy", ["usage", "--json"], {
      timeout: 25_000,
      maxBuffer: 2_000_000,
    });

    return result.stdout;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }

    throw new Error("`agy usage --json` failed. Check that Antigravity CLI is signed in.", {
      cause: error,
    });
  }
}

export function parseUsage(text: string): Snapshot {
  const parsed = parseOutput(text);

  if (parsed?.status !== "SUCCESS") {
    throw new Error("Cannot read `agy usage --json`. Update Antigravity CLI and sign in again.");
  }

  const windows = parsed.command.data.groups.flatMap((group) =>
    group.buckets.map((bucket): Window => ({
      id: bucket.id,
      label: `${group.name.replace(/\s+models$/iu, "")} ${periodLabel(bucket.window)}`,
      usedPercent: Math.round((1 - bucket.remaining_fraction) * 1000) / 10,
      resetsAt: readReset(bucket.reset_time),
    }))
  );

  return {
    provider: "antigravity",
    displayName: "Antigravity",
    account: { name: null, id: null },
    plan: null,
    limited: windows.some((window) => window.usedPercent >= 100),
    windows,
    resets: {
      available: null,
      credits: [],
      supported: false,
      note: "Antigravity does not expose banked reset credits or claims.",
    },
  };
}

function parseOutput(text: string) {
  try {
    const result = OutputSchema.safeParse(JSON.parse(text));

    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function periodLabel(window: string) {
  return window === "weekly" ? "Weekly" : window;
}

/** An unused window reports the Unix epoch: it has no reset until usage starts it. */
function readReset(value: string | null | undefined) {
  const time = value ? Date.parse(value) : 0;

  return time > 0 ? new Date(time).toISOString() : null;
}
