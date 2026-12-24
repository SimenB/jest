---
'@jest/transform': minor
---

Transform ES modules that Node cannot load by itself, such as `.tsx` files, when `globalSetup`, `globalTeardown`, runners and test environments `import` them, and resolve their relative imports without a file extension through `moduleFileExtensions`
