import { defineCommand } from "@crustjs/core";

import {
  assertCanPrompt,
  CommonFlagDefs,
  confirmRemoval,
  InteractiveFlagDef,
  ListFlagDefs,
  openLocalLayer,
  openWorkspace,
} from "#commands/flags.ts";
import { getSkillEntries } from "#skills/browse.ts";
import { listSkills, removeSkills, updateSkills } from "#skills/index.ts";
import { Ui } from "#ui.ts";

export const ListCommand = defineCommand(
  "list",
  {
    aliases: ["ls"],
    description: "List skills and their status. A project also lists its local manifest.",
  },
  (command) =>
    command
      .flags({ ...CommonFlagDefs, ...ListFlagDefs, ...InteractiveFlagDef })
      .action(async ({ flags }) => {
        if (flags.json) {
          Ui.quiet();
        }

        if (flags.interactive) {
          assertCanPrompt("skills list -i");
        }

        const shared = await openWorkspace(flags);
        const local = await openLocalLayer(shared);
        const entries = flags.interactive ? await getSkillEntries(shared, local) : [];

        if (entries.length === 0) {
          await listSkills(shared, local, {
            json: flags.json ?? false,
            verbose: flags.verbose ?? false,
          });

          return;
        }

        const title = shared.scope.kind === "global" ? "Global skills" : "Project skills";
        // The panel loads only for browsing, so other commands start without it.
        const { browse } = await import("#browse.ts");
        const choice = await browse(title, entries);

        if (choice === undefined) {
          return;
        }

        // The chosen change runs as `update` or `remove` would, with the same output.
        Ui.configureLedger(flags["dry-run"] ?? false, false, flags.verbose ?? false);

        if (choice.action === "update") {
          await updateSkills(choice.workspace, [choice.name]);
        } else if (await confirmRemoval(choice.workspace, [choice.name])) {
          await removeSkills(choice.workspace, [choice.name]);
        }
      })
);
