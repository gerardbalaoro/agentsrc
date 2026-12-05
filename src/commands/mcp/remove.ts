import { defineCommand } from "@crustjs/core";

import {
  assertCanPrompt,
  chooseNames,
  CommonFlagDefs,
  confirmRemoval,
  InteractiveFlagDef,
  MutationFlagDefs,
  startMutation,
  LocalFlagDef,
  openWorkspace,
} from "#commands/flags.ts";
import { UsageError } from "#errors.ts";
import { getServerOptions } from "#mcp/browse.ts";
import { removeServers } from "#mcp/index.ts";
import { Ui } from "#ui.ts";

export const RemoveCommand = defineCommand(
  "remove",
  {
    aliases: ["rm", "uninstall"],
    description: "Remove MCP servers from the manifest and harnesses",
  },
  (command) =>
    command
      .args({ description: "Servers to remove", name: "names", type: "string", variadic: true })
      .flags({ ...CommonFlagDefs, ...MutationFlagDefs, ...LocalFlagDef, ...InteractiveFlagDef })
      .action(async ({ args, flags }) => {
        startMutation(flags);
        const names = args.names ?? [];

        if (names.length > 0 && flags.interactive) {
          throw new UsageError("Name servers or use -i, not both.");
        }

        if (names.length > 0) {
          await removeServers(await openWorkspace(flags), names);

          return;
        }

        // Without names, a terminal offers the list; a script still gets the usage error.
        if (!flags.interactive && (flags.yes || !Ui.isInteractive())) {
          throw new UsageError("`mcp remove` needs at least one server name, or -i.");
        }

        assertCanPrompt("mcp remove -i");
        const workspace = await openWorkspace(flags);

        const chosen = await chooseNames(
          "Which MCP servers do you want to remove?",
          getServerOptions(workspace, "remove"),
          "No MCP servers to remove."
        );

        if (chosen.length > 0 && (await confirmRemoval(workspace, chosen))) {
          await removeServers(workspace, chosen);
        }
      })
);
