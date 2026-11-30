import { defineCommand } from "@crustjs/core";

import { CommonFlagDefs, JsonFlagDef, openLocalLayer, openWorkspace } from "#commands/flags.ts";
import { listSkills } from "#skills/index.ts";

export const ListCommand = defineCommand(
  "list",
  {
    aliases: ["ls"],
    description: "List skills and their status. A project also lists its local manifest.",
  },
  (command) =>
    command.flags({ ...CommonFlagDefs, ...JsonFlagDef }).action(async ({ flags }) => {
      const shared = await openWorkspace(flags);
      const local = await openLocalLayer(shared);
      await listSkills(shared, local, { json: flags.json ?? false });
    })
);
