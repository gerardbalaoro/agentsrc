import { defineCommand } from "@crustjs/core";

import { CommonFlagDefs, ListFlagDefs, openLocalLayer, openWorkspace } from "#commands/flags.ts";
import { listSkills } from "#skills/index.ts";
import { Ui } from "#ui.ts";

export const ListCommand = defineCommand(
  "list",
  {
    aliases: ["ls"],
    description: "List skills and their status. A project also lists its local manifest.",
  },
  (command) =>
    command.flags({ ...CommonFlagDefs, ...ListFlagDefs }).action(async ({ flags }) => {
      if (flags.json) {
        Ui.quiet();
      }

      const shared = await openWorkspace(flags);
      const local = await openLocalLayer(shared);
      await listSkills(shared, local, {
        json: flags.json ?? false,
        verbose: flags.verbose ?? false,
      });
    })
);
