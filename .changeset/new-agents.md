---
"agentsrc": minor
---

agentsrc now supports three more agents: Antigravity (`antigravity`), Pi (`pi`), and oh-my-pi
(`oh-my-pi`). Add their IDs to `agents`, or let agentsrc detect them, and your skills and MCP
servers are installed for them like any other agent. One `antigravity` entry covers the Antigravity
app, IDE, and CLI.

`arc usage` shows your Antigravity and oh-my-pi limits. Run `arc usage agy` or `arc usage omp` to
check one of them. A limit without a known reset time now shows only what is left, instead of "Reset
unknown".
