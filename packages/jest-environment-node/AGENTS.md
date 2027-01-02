# `jest-environment-node` / `jest-environment-jsdom` — agent notes

Both implement the `JestEnvironment` interface from `@jest/environment`. Read this when writing a custom environment.

## The `JestEnvironment` interface

Key members every environment must provide:

- `global` — the VM context object. `jest-runtime` installs module globals here.
- `fakeTimers` / `fakeTimersModern` — created by the environment; both must be non-null (one will be used depending on `legacyFakeTimers` config).
- `getVmContext()` — returns the `node:vm` `Context`. Must return `null` after `teardown()`, which prevents module execution in a torn-down environment.
- `exportConditions()` — package.json export conditions for module resolution. Default: `customExportConditions` field.
- `handleTestEvent?(event, state)` — optional; receives every jest-circus event. Async handlers are awaited.
- `setup()` / `teardown()` — lifecycle hooks. `teardown()` is called even if `setup()` threw. Call `super.teardown()` when extending.

## `jest-environment-node` specifics

**Export conditions**: `['node', 'node-addons']` by default. Override via `testEnvironmentOptions.customExportConditions`.

**Global object**: The context is created with `vm.constants.DONT_CONTEXTIFY`, so `global` is an ordinary global object. Don't pass an object to `createContext()`: Node then intercepts every access to a global, which makes reading one about 100 times slower. When you change how the global object is created, run `yarn compare-benchmark --base upstream/main expect/sandbox toEqual-array`.

**`GlobalsCleaner`**: Remembers the values that are on `global` at the end of the constructor. At teardown, it cleans up the values that aren't among them. This is how the built-ins and Jest's own globals survive while user-created globals are cleaned up. A value that a test overwrote or deleted before teardown isn't cleaned up.

**`globalsCleanup`**: `testEnvironmentOptions.globalsCleanup: 'on' | 'soft' | 'off'`. `'on'` deletes the properties of tracked globals at teardown, `'soft'` (default) instead wraps them in accessors that emit a `JEST-01` deprecation warning, but leaves arrays as they are, `'off'` disables cleanup. Each environment uses its own mode, so test files with different modes can run in the same worker. `Symbol.for('$$jest-deletion-mode')` on the worker's `globalThis` only holds the mode of the last environment that was created.

**`TimerTracker`**: Provides `setTimeout` and `setInterval` for the sandbox globals and, through `Symbol.for('$$jest-timers-module')` on the environment, which `jest-runtime` reads, for `node:timers`. It clears active timers that are `unref()`-ed at teardown. Timers that keep the process running stay active: `--detectOpenHandles` and the "Cannot log after tests are done" error depend on them. `process.getBuiltinModule('timers')` returns the module from Node.js, so its timers aren't tracked.

**Storage globals** (`localStorage`/`sessionStorage`): Installed as passthrough getters on Node 25+ to avoid warnings and keep `GlobalsCleaner` away from them.

## `jest-environment-jsdom` specifics

The concrete class is a thin wrapper over `jest-environment-jsdom-abstract`, which accepts the `jsdom` module as a constructor argument.

**Export conditions**: `['browser']` by default — resolves browser-oriented package.json `exports` entries.

**JSDOM versions**: The abstract class handles both JSDOM 26 (`virtualConsole.sendTo`) and JSDOM 27+ (`virtualConsole.forwardTo`).

## Benchmark

Run it when you change `GlobalsCleaner`, or `deleteProperties` in `packages/jest-util/src/garbage-collection-utils.ts`. It spawns the built CLI, so run `yarn build:js` first:

```bash
node packages/jest-environment-node/__benchmarks__/test.mts # every case, with 200,000 and 1,000,000 properties
node packages/jest-environment-node/__benchmarks__/test.mts array # or record
node packages/jest-environment-node/__benchmarks__/test.mts 5000000 array # one size
```

Each case runs with every `globalsCleanup` mode. Read the `cleanup` column, not `total`. Use `yarn compare-benchmark` to compare two revisions. If `per property` is clearly higher at 1,000,000 properties than at 200,000, a cost grows faster than the number of properties.

## Hard rules

- Never share mutable state between environment instances — each test file gets its own instance.
- `teardown()` must be idempotent.
