/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Measures what the jsdom environment costs per test file: creating the window,
 * installing the globals, and tearing it down. All test files run in one
 * process. There are two cases, with the same number of files and tests:
 *
 *   empty  the tests do not touch the document
 *   dom    each test adds elements to the document and leaves them there, so
 *          the teardown has a populated document to close
 *
 * Every test file in `dom` first checks that its document is empty.
 *
 * This spawns the built CLI, so run `yarn build:js` first.
 *
 * To start the test, run:
 *   node packages/jest-environment-jsdom/__benchmarks__/test.mts
 *   node packages/jest-environment-jsdom/__benchmarks__/test.mts 400
 *
 * The argument is the number of test files. Without it, each case runs with 50
 * and with 200 files: if `per file` is clearly higher at the larger size, each
 * file makes the next ones slower. `per file` leaves out `startup`, which is the
 * same fixture with one file, and which includes loading `jsdom`. To compare
 * two revisions, read `per file`, and alternate between the two builds.
 */

import * as os from 'node:os';
import * as path from 'node:path';
import fs from 'graceful-fs';
import {
  formatSamples,
  median,
  timeJest,
} from '../../../benchmarks/timeJest.mts';

const STARTUP_FILES = 1;
const DEFAULT_FILE_COUNTS = [50, 200];
const TESTS_PER_FILE = 10;
const ELEMENTS_PER_TEST = 100;

const CASES = {
  dom: `
test('starts with an empty document', () => {
  expect(document.body.childElementCount).toBe(0);
});

for (let index = 1; index < ${TESTS_PER_FILE}; index++) {
  test('test ' + index, () => {
    for (let count = 0; count < ${ELEMENTS_PER_TEST}; count++) {
      const element = document.createElement('div');
      element.textContent = 'element ' + count;
      element.addEventListener('click', () => {});
      document.body.append(element);
    }
    expect(document.body.childElementCount).toBe(index * ${ELEMENTS_PER_TEST});
  });
}
`,
  empty: `
for (let index = 0; index < ${TESTS_PER_FILE}; index++) {
  test('test ' + index, () => {
    expect(index).toBe(index);
  });
}
`,
};
type Case = keyof typeof CASES;

const TEST_COUNT_REPORTER = path.resolve(
  import.meta.dirname,
  '../../../benchmarks/testCountReporter.mts',
);

function writeFixture(cwd: string, name: Case, fileCount: number) {
  fs.mkdirSync(path.join(cwd, '__tests__'), {recursive: true});

  const manifest = {
    jest: {
      reporters: ['default', TEST_COUNT_REPORTER],
      // The fixture is outside the repo, where the name does not resolve.
      testEnvironment: path.resolve(import.meta.dirname, '..'),
      transform: {},
    },
    name: `jest-environment-jsdom-benchmark-${name}`,
    private: true,
    version: '0.0.0',
  };
  fs.writeFileSync(
    path.join(cwd, 'package.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  for (let file = 0; file < fileCount; file++) {
    fs.writeFileSync(
      path.join(cwd, '__tests__', `benchmark${file}.test.js`),
      CASES[name],
    );
  }
}

function timeFiles(name: Case, fileCount: number) {
  const cwd = path.join(root, `${name}-${fileCount}`);
  writeFixture(cwd, name, fileCount);
  return timeJest(cwd, {
    BENCHMARK_TESTS: String(fileCount * TESTS_PER_FILE),
    // `JEST_JASMINE=1` in the shell makes Jest run `jest-jasmine2`.
    JEST_JASMINE: '',
  });
}

function measure(name: Case, fileCount: number, startupSamples: Array<number>) {
  const startup = median(startupSamples);
  const totalSamples = timeFiles(name, fileCount);
  const total = median(totalSamples);
  const perFile = (total - startup) / (fileCount - STARTUP_FILES);

  console.log(
    [
      `${name.padEnd(5)} ${String(fileCount).padStart(5)} files`,
      `total ${total.toFixed(0)} ms`,
      `startup ${startup.toFixed(0)} ms`,
      `per file ${perFile.toFixed(2)} ms`,
      `(total samples ${formatSamples(totalSamples)}, startup samples ${formatSamples(startupSamples)})`,
    ].join(' | '),
  );
}

const args = process.argv.slice(2);
const fileCounts = args.length === 0 ? DEFAULT_FILE_COUNTS : args.map(Number);

if (
  args.length > 1 ||
  fileCounts.some(
    fileCount => !Number.isSafeInteger(fileCount) || fileCount <= STARTUP_FILES,
  )
) {
  throw new Error(
    `the only argument is a number of test files above ${STARTUP_FILES}`,
  );
}

const root = fs.mkdtempSync(
  path.join(os.tmpdir(), 'jest-environment-jsdom-benchmark-'),
);

try {
  const emptyStartup = timeFiles('empty', STARTUP_FILES);
  const domStartup = timeFiles('dom', STARTUP_FILES);

  for (const fileCount of fileCounts) {
    measure('empty', fileCount, emptyStartup);
    measure('dom', fileCount, domStartup);
  }
} finally {
  fs.rmSync(root, {force: true, recursive: true});
}
