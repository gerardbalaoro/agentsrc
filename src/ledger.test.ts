import { describe, expect, it } from "bun:test";

import { toTitleCase } from "#ledger.ts";

describe("toTitleCase", () => {
  it("a lowercase phrase", () => {
    expect(toTitleCase("would remove 1 skill")).toBe("Would Remove 1 Skill");
  });

  it("an acronym", () => {
    expect(toTitleCase("removed 2 MCP servers")).toBe("Removed 2 MCP Servers");
  });

  it("a hyphenated word", () => {
    expect(toTitleCase("built-in agents")).toBe("Built-in Agents");
  });

  it("an accented letter", () => {
    expect(toTitleCase("élan")).toBe("Élan");
  });

  it("an empty string", () => {
    expect(toTitleCase("")).toBe("");
  });
});
