---
jest-circus: patch
---

Run `test.only` inside `describe.skip` and skip the unfocused tests in the file, because the innermost modifier overrides its parents. The `beforeAll` and `afterAll` hooks of a `describe.skip` block now run when a `test.only` or `describe.only` inside it runs. A `describe.skip` block with only `test.todo` tests no longer makes the `beforeAll` and `afterAll` hooks outside it run
