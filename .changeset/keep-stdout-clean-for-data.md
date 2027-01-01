---
'@jest/core': patch
'@jest/reporters': patch
jest-util: minor
---

Print only the data to stdout with `--json`, `--listTests`, `--collectTests`, `--showConfig` and the `text-lcov` coverage reporter. Other output that goes through `process.stdout`, for example from tests, config files or custom reporters, goes to stderr
