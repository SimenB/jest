---
jest-haste-map: patch
---

Find the dependencies that follow a string with `//` or `/*` in it, such as a URL or the glob `'src/*.js'`. The default dependency extractor took these for the start of a comment and dropped the code up to the end of the line or the next `*/`, so `--findRelatedTests` and `--onlyChanged` could miss a test.
