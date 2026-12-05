import { defineCommand } from "@crustjs/core";
import { ZodError } from "zod";

import { JsonFlagDef } from "#commands/flags.ts";
import { ReportedError, UsageError } from "#errors.ts";
import { HarnessNames } from "#harness/ids.ts";
import { AllAdapters } from "#harness/registry.ts";
import { Ui } from "#ui.ts";
import {
  createReport,
  creditLabel,
  formatReport,
  hasClaimableReset,
  reportTitle,
} from "#usage/report.ts";
import { resetUsage } from "#usage/reset.ts";

const HarnessArg = {
  name: "harness",
  type: "string",
  description: "Harness: claude-code, codex, opencode, antigravity, or oh-my-pi",
} as const;

const ResetCommand = defineCommand(
  "reset",
  { description: "Choose and claim a banked reset" },
  (command) =>
    command
      .args(HarnessArg)
      .flags({
        ...JsonFlagDef,
        next: { type: "boolean", description: "Choose the reset that expires first" },
        yes: { type: "boolean", short: "y", description: "Claim without confirmation" },
        credit: {
          type: "string",
          description: "Explicit credit ID, including when retrying a claim",
        },
        "request-id": {
          type: "string",
          description: "Original request ID for retrying an uncertain claim",
        },
      })
      .action(async ({ args, flags }) => {
        if (!flags.json) {
          Ui.frame();
        }

        const selected = await chooseResetAccount(args.harness);

        if (!selected) {
          return;
        }

        const { agent, account } = selected;

        // Without a frame, steps such as the request ID still reach stderr for recovery.
        const ui = flags.json ? { ...Ui, step: (message: string) => Ui.info(message) } : Ui;

        const result = await resetUsage(
          agent,
          account,
          {
            next: flags.next ?? false,
            yes: flags.yes ?? false,
            credit: flags.credit,
            requestId: flags["request-id"],
          },
          ui
        );

        if (!result) {
          return;
        }

        const { claim, credit, identity, restores } = result;

        if (flags.json) {
          Ui.json(claim);
        }

        if (!claim.success) {
          throw new Error(`${agent.name} didn’t claim the reset (${claim.outcome}).`);
        }

        if (flags.json) {
          return;
        }

        Ui.box(
          "Claimed 1 Reset",
          [
            `${Ui.style("green", "✓", true, process.stderr)} ${credit ? creditLabel(credit) : "Reset"}`,
            field("Agent", agent.name),
            ...(identity ? [field("Account", identity)] : []),
            ...(restores.length > 0 ? [field("Restores", restores.join(", "))] : []),
          ],
          true
        );
      })
);

export const UsageCommand = defineCommand(
  "usage",
  { description: "Show provider limits, reset timing, and banked resets" },
  (command) =>
    command
      .args(HarnessArg)
      .flags(JsonFlagDef)
      .add(ResetCommand)
      .action(async ({ args, flags }) => {
        if (flags.json) {
          Ui.quiet();
        } else {
          Ui.frame();
        }

        const selected = args.harness
          ? [selectHarness(args.harness)]
          : AllAdapters.filter((adapter) => adapter.detect() && adapter.usage);

        const progress =
          !flags.json &&
          Ui.isInteractive() &&
          process.env.NO_COLOR === undefined &&
          process.env.TERM !== "dumb"
            ? Ui.spinner()
            : undefined;

        progress?.start("Checking usage");

        const results = await Promise.all(
          [...new Set(selected)].map(async (adapter) => {
            const source = adapter.usage;

            if (!source) {
              throw new UsageError(`Usage is unavailable for ${adapter.id}.`);
            }

            const { provider } = source;
            const name = HarnessNames[adapter.id];

            try {
              const account = await source.connect();

              if (!account) {
                return {
                  provider,
                  name,
                  report: null,
                  error: args.harness ? `Sign in with the ${provider} CLI first.` : null,
                  message: args.harness ? `Sign in with the ${name} CLI first.` : null,
                };
              }

              const snapshot = await account.read();

              return {
                provider,
                name,
                report: createReport(snapshot, Date.now()),
                error: null,
                message: null,
              };
            } catch (error) {
              // Schema errors can contain fragments of untrusted provider responses.
              const isKnown = error instanceof Error && !(error instanceof ZodError);

              return {
                provider,
                name,
                report: null,
                error: isKnown
                  ? error.message
                  : `${provider}: unexpected provider response. Try updating agentsrc.`,
                message: isKnown
                  ? capitalize(error.message.replace(`${provider}: `, ""))
                  : `Unexpected response from ${name}.`,
              };
            }
          })
        );

        progress?.clear();

        const reports = results.flatMap((result) => (result.report ? [result.report] : []));

        const errors = results.flatMap((result) =>
          result.error ? [{ provider: result.provider, message: result.error }] : []
        );

        if (flags.json) {
          Ui.json({ providers: reports, errors });

          if (reports.length === 0 || errors.length > 0) {
            throw new ReportedError("Could not retrieve all requested provider usage.");
          }

          return;
        }

        const columns = process.stderr.isTTY ? process.stderr.columns : undefined;

        for (const result of results) {
          if (result.report) {
            const title = reportTitle(result.report, result.name, true);
            const lines = formatReport(result.report, Date.now(), { color: true, columns });

            Ui.box(title, lines.split("\n"));
          } else if (result.message) {
            Ui.failure(
              `${Ui.style("cyan", result.name, true, process.stderr)}  ${Ui.style("red", "Unavailable", true, process.stderr)}\n${result.message}`
            );
          }
        }

        if (errors.length > 0) {
          throw new Error(
            `Unable to fetch usage for ${errors.length} ${errors.length === 1 ? "agent" : "agents"}.`
          );
        }

        if (reports.length === 0) {
          throw new Error(
            "No signed-in agents found. Sign in to a supported agent, then try again."
          );
        }

        if (reports.some((report) => hasClaimableReset(report))) {
          Ui.hint(`Run ${Ui.code("arc usage reset")} to claim a banked reset.`);
        }
      })
);

function selectHarness(value: string) {
  const adapter = AllAdapters.find(
    (item) =>
      item.id === value || item.usage?.provider === value || item.usage?.aliases?.includes(value)
  );

  if (!adapter?.usage) {
    throw new UsageError(
      `Usage is unavailable for \`${value}\`. Choose ${AllAdapters.flatMap((item) => (item.usage ? [item.id] : [])).join(", ")}.`
    );
  }

  return adapter;
}

async function chooseResetAccount(harness: string | undefined) {
  if (harness) {
    const adapter = selectHarness(harness);
    const source = adapter.usage;

    if (!source) {
      throw new UsageError(`Usage is unavailable for ${harness}.`);
    }

    const account = await source.connect();
    const name = HarnessNames[adapter.id];

    if (!account) {
      throw new Error(`Sign in with the ${name} CLI first.`);
    }

    return { agent: { id: adapter.id, name, provider: source.provider }, account };
  }

  if (!Ui.isInteractive()) {
    throw new UsageError("Run in a terminal to choose an agent, or pass a harness name.");
  }

  const connections = await Promise.all(
    AllAdapters.filter((adapter) => adapter.detect()).map(async (adapter) => {
      const source = adapter.usage;

      if (!source) {
        return null;
      }

      // One agent that cannot connect, such as an expired login, must not hide the others.
      const account = await source.connect().catch(() => null);

      const agent = { id: adapter.id, name: HarnessNames[adapter.id], provider: source.provider };

      return account?.claimReset ? { agent, account } : null;
    })
  );

  const accounts = connections.filter((connection) => connection !== null);

  if (accounts.length === 0) {
    throw new Error("No signed-in agent supports claiming resets.");
  }

  const chosen = await Ui.pick(
    "Which agent’s reset do you want to claim?",
    accounts.map(({ agent }) => ({ value: agent.id, label: agent.name }))
  );

  return accounts.find(({ agent }) => agent.id === chosen) ?? null;
}

function field(label: string, value: string) {
  return `  ${Ui.style("dim", `${label}:`, true, process.stderr)} ${value}`;
}

function capitalize(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}
