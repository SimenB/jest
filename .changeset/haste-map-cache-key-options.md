---
jest-haste-map: patch
---

Keep a separate haste map cache for each value of `retainAllFiles` and `skipPackageJson`. A cache written with one value was reused with the other, and Watchman then reported no change, so the files in `node_modules` stayed in or out of the map. `skipPackageJson` now also skips the `package.json` in `rootDir`.
