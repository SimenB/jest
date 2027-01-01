---
'@jest/core': major
'@jest/reporters': major
jest-cli: patch
jest-config: major
jest-util: minor
---

Print the test report to stdout. It goes to stderr with `--useStderr`, and when stdout carries data: with `--json`, `--listTests`, `--collectTests` or the `text-lcov` coverage reporter. `--useStderr` now also applies to the coverage tables
