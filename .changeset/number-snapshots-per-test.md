---
'@jest/snapshot-utils': minor
'@jest/types': minor
expect: minor
jest-circus: major
jest-jasmine2: major
jest-snapshot: major
---

Number snapshots per test, so tests with the same full name no longer take each other's snapshots with `--randomize` or `test.concurrent`. The second test with a name now writes `name 2.1`, and a snapshot is reported obsolete even if a skipped or failed test has the same name. Record these snapshots again with `--updateSnapshot`. `SnapshotState.fail()` takes an options object
