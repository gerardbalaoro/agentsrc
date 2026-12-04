import { expect, test } from "bun:test";

import { createOhMyPiUsage } from "#harness/adapters/oh-my-pi/usage.ts";

/** The documented shape of `omp usage --json`, trimmed. */
const Output = {
  generatedAt: 1_765_000_000_000,
  reports: [
    {
      provider: "anthropic",
      fetchedAt: 1_765_000_000_000,
      metadata: { subscriptionPlan: "Max 20x" },
      limits: [
        {
          id: "5h",
          label: "Claude 5 Hour",
          scope: { provider: "anthropic", accountId: "acct" },
          window: { id: "5h", label: "5 Hour", resetsAt: Date.parse("2026-12-05T00:00:00Z") },
          amount: { usedFraction: 0.25, unit: "percent" },
          status: "ok",
        },
        {
          id: "credits",
          label: "Credit balance",
          scope: { provider: "anthropic" },
          amount: { remaining: 12, unit: "usd" },
        },
      ],
    },
  ],
  accountsWithoutUsage: [],
  disabledCredentials: [],
  capacity: {},
};

test("limits with a used share become windows; balances without one are left out", async () => {
  const source = createOhMyPiUsage(() => Promise.resolve(JSON.stringify(Output)));
  const account = await source.connect();
  const snapshot = await account?.read();

  expect(snapshot?.windows).toEqual([
    {
      id: "acct:5h",
      label: "Claude 5 Hour",
      usedPercent: 25,
      resetsAt: "2026-12-05T00:00:00.000Z",
    },
  ]);
  expect(snapshot?.plan).toBe("Max 20x");
  expect(snapshot?.limited).toBe(false);
});

test("no account is connected when omp is not installed, and bad output is reported", async () => {
  expect(await createOhMyPiUsage(() => Promise.resolve(null)).connect()).toBeNull();
  await expect(createOhMyPiUsage(() => Promise.resolve("oops")).connect()).rejects.toThrow(
    "Cannot read `omp usage --json`"
  );
});
