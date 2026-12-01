import { defineCommand } from "@crustjs/core";

import { CommonFlagDefs, JsonFlagDef, openLocalLayer, openWorkspace } from "#commands/flags.ts";
import { listServers } from "#mcp/index.ts";

export const ListCommand = defineCommand(
  "list",
  {
    aliases: ["ls"],
    description: "List MCP servers and their status. A project also lists its local manifest.",
  },
  (command) =>
    command.flags({ ...CommonFlagDefs, ...JsonFlagDef }).action(async ({ flags }) => {
      const shared = await openWorkspace(flags);
      const local = await openLocalLayer(shared);
      await listServers(shared, local, { json: flags.json ?? false });
    })
);
