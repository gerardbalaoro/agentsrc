import { expect, test } from "bun:test";

import { createAntigravityUsage } from "#harness/adapters/antigravity/usage.ts";

/** Trimmed from real `agy usage --json` output. */
function output(status = "SUCCESS") {
  return JSON.stringify({
    status,
    response: "",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 0.75,
                reset_time: "2026-12-11T17:44:11Z",
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0,
                reset_time: "2026-12-04T22:44:11Z",
              },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 1,
                reset_time: "1970-01-01T00:00:00Z",
              },
            ],
          },
        ],
      },
    },
  });
}

test("each model group's buckets become windows, and an epoch reset is unknown", async () => {
  const account = await createAntigravityUsage(() => Promise.resolve(output())).connect();
  const snapshot = await account?.read();

  expect(snapshot?.windows).toEqual([
    {
      id: "gemini-weekly",
      label: "Gemini Weekly",
      usedPercent: 25,
      resetsAt: "2026-12-11T17:44:11.000Z",
    },
    { id: "gemini-5h", label: "Gemini 5h", usedPercent: 100, resetsAt: "2026-12-04T22:44:11.000Z" },
    { id: "3p-5h", label: "Claude and GPT 5h", usedPercent: 0, resetsAt: null },
  ]);
  expect(snapshot?.limited).toBe(true);
  expect(account?.claimReset).toBeUndefined();
});

test("no account is connected when agy is not installed", async () => {
  expect(await createAntigravityUsage(() => Promise.resolve(null)).connect()).toBeNull();
});

test.each([
  ["a failed status", output("ERROR")],
  ["text that is not JSON", "Please sign in"],
])("%s is reported as unreadable", async (_case, text) => {
  const source = createAntigravityUsage(() => Promise.resolve(text));

  await expect(source.connect()).rejects.toThrow("Cannot read `agy usage --json`");
});
