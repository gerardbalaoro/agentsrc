import { defineCommand } from "@crustjs/core";

import {
  chooseNames,
  CommonFlagDefs,
  confirmRemoval,
  InteractiveFlagDef,
  MutationFlagDefs,
  startMutation,
  LocalFlagDef,
  openWorkspace,
  assertCanPrompt,
} from "#commands/flags.ts";
import { UsageError } from "#errors.ts";
import { getSkillOptions } from "#skills/browse.ts";
import { removeSkills } from "#skills/index.ts";
import { Ui } from "#ui.ts";

export const RemoveCommand = defineCommand(
  "remove",
  { aliases: ["rm", "uninstall"], description: "Remove skills from the manifest and harnesses" },
  (command) =>
    command
      .args({ description: "Skills to remove", name: "names", type: "string", variadic: true })
      .flags({ ...CommonFlagDefs, ...MutationFlagDefs, ...LocalFlagDef, ...InteractiveFlagDef })
      .action(async ({ args, flags }) => {
        startMutation(flags);
        const names = args.names ?? [];

        if (names.length > 0 && flags.interactive) {
          throw new UsageError("Name skills or use -i, not both.");
        }

        if (names.length > 0) {
          await removeSkills(await openWorkspace(flags), names);

          return;
        }

        // Without names, a terminal offers the list; a script still gets the usage error.
        if (!flags.interactive && (flags.yes || !Ui.isInteractive())) {
          throw new UsageError("`skills remove` needs at least one skill name, or -i.");
        }

        assertCanPrompt("skills remove -i");
        const workspace = await openWorkspace(flags);

        const chosen = await chooseNames(
          "Which skills do you want to remove?",
          await getSkillOptions(workspace),
          "No skills to remove."
        );

        if (chosen.length > 0 && (await confirmRemoval(workspace, chosen))) {
          await removeSkills(workspace, chosen);
        }
      })
);
