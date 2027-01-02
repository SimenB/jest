---
'@jest/core': patch
jest-environment-node: minor
jest-runtime: minor
---

Clear timers that are still active at teardown and had `unref()` called on them, also if they come from `node:timers`. A module that starts such a timer, as `setInterval(cleanUp, 60_000).unref()` does, kept its whole test file in memory
