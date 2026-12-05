---
"agentsrc": minor
---

agentsrc now needs Node.js 24 or later when installed with npm. Upgrade Node before you update
agentsrc. The standalone binaries are not affected.

`arc ui` is removed. Use `-i` on `list`, `update`, and `remove` instead, as described below. To
import entries that other tools installed, use `arc init` or `install --force`.

Choose skills and MCP servers from a list. Add `-i` to `list`, `update`, or `remove`:

- `arc skills update -i` and `arc mcp update -i` update only the entries you check with Space.
- `arc skills remove -i` and `arc mcp remove -i` remove the entries you check after you confirm.
  Running `remove` with no names in a terminal shows the same list.
- `arc skills list -i` opens a full-screen list that you filter by typing. Press Enter to see a
  skill's description, source, and path, then `e` to edit it, `o` to show it in your file manager,
  `u` to update it, or `d` to remove it. `arc mcp list -i` works the same way, and `e` opens the
  manifest that declares the server. The list fits narrow terminals.
