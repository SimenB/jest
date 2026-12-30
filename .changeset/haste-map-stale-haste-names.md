---
jest-haste-map: patch
---

Stop resolving a haste name that a file no longer has. With a cached haste map, a package whose `name` changed stayed resolvable under the old name when Watchman reported the change, and a name collision stayed in place after one of the colliding files got another name.
