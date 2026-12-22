---
'@jest/reporters': patch
---

Stop a `coverageThreshold` path from matching siblings that share its prefix, such as `./src/foobar` for `./src/foo`
