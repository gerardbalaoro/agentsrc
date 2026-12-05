import { copyFile, rm } from "node:fs/promises";

await rm(new URL("../dist", import.meta.url), { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ["./src/index.ts"],
  target: "node",
  outdir: "./dist",
  splitting: true,
  banner: "#!/usr/bin/env node",
});

if (!result.success) {
  throw new AggregateError(result.logs, "Failed to build arc.");
}

// The bundle includes tui, whose Apache-2.0 license must travel with it.
await copyFile("node_modules/tui/LICENSE", "dist/tui-LICENSE.txt");
