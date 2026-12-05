import { describe, expect, it } from "bun:test";

import { getSkillChoices } from "#skills/browse.ts";
import { createTempDir, writeFiles } from "#test/support/temp.ts";
import { loadWorkspace } from "#workspace.ts";

describe("getSkillChoices", () => {
  it("a skill whose frontmatter does not parse", async () => {
    const root = await createTempDir();

    await writeFiles(root, {
      ".agents/agents.toml": 'agents = ["claude-code"]\n[skills]\nbeta = "../vendor/beta"\n',
      ".agents/skills/beta/SKILL.md": "---\nname: beta\ndescription: [oops\n---\nBeta\n",
    });

    const flags = { dryRun: false, frozen: false, global: false, local: false, yes: true };
    const workspace = await loadWorkspace({ ...flags, agents: undefined }, root);

    expect(await getSkillChoices(workspace)).toEqual([
      { name: "beta", status: "Missing", description: undefined },
    ]);
  });
});
