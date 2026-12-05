import { defineCommand } from "@crustjs/core";

import {
  assertCanPrompt,
  CommonFlagDefs,
  confirmRemoval,
  InteractiveFlagDef,
  JsonFlagDef,
  openLocalLayer,
  openWorkspace,
} from "#commands/flags.ts";
import { getServerEntries } from "#mcp/browse.ts";
import { listServers, removeServers, updateServers } from "#mcp/index.ts";
import { Ui } from "#ui.ts";

export const ListCommand = defineCommand(
  "list",
  {
    aliases: ["ls"],
    description: "List MCP servers and their status. A project also lists its local manifest.",
  },
  (command) =>
    command
      .flags({ ...CommonFlagDefs, ...JsonFlagDef, ...InteractiveFlagDef })
      .action(async ({ flags }) => {
        if (flags.json) {
          Ui.quiet();
        }

        if (flags.interactive) {
          assertCanPrompt("mcp list -i");
        }

        const shared = await openWorkspace(flags);
        const local = await openLocalLayer(shared);
        const entries = flags.interactive ? await getServerEntries(shared, local) : [];

        if (entries.length === 0) {
          await listServers(shared, local, { json: flags.json ?? false });

          return;
        }

        const title = shared.scope.kind === "global" ? "Global MCP servers" : "Project MCP servers";
        // The panel loads only for browsing, so other commands start without it.
        const { browse } = await import("#browse.ts");
        const choice = await browse(title, entries);

        if (choice === undefined) {
          return;
        }

        // The chosen change runs as `update` or `remove` would, with the same output.
        Ui.configureLedger(flags["dry-run"] ?? false, false, false);

        if (choice.action === "update") {
          await updateServers(choice.workspace, [choice.name]);
        } else if (await confirmRemoval(choice.workspace, [choice.name])) {
          await removeServers(choice.workspace, [choice.name]);
        }
      })
);
