---
'@jest/core': minor
'@jest/reporters': minor
'@jest/types': minor
jest-cli: minor
jest-config: minor
---

Add the experimental flags `--saveShard` and `--mergeShards`. Shards can save their test results, and a later run without tests merges them and calls the reporters once for all shards. Use `--shardDirectory` to choose where the files are saved. Coverage is not supported yet
