/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Measures what Babel coverage costs after the tests of a file have run:
 *  - `copyCoverage` in `jest-runtime` copies the coverage of all modules that
 *    one test file loaded.
 *  - `CoverageMerger` adds the coverage of each test file to the total. A case
 *    merges all test files into an empty total.
 *
 * Both are internal, so this loads them from `src` through Babel.
 *
 * To start the test, run:
 *   node --allow-natives-syntax packages/jest-reporters/__benchmarks__/test.mts
 */

import * as assert from 'node:assert';
import {createRequire} from 'node:module';
import * as path from 'node:path';
import {mock} from 'node:test';
import {Suite} from 'bench-node';
import istanbulCoverage, {
  type CoverageMapData,
  type FileCoverageData,
} from 'istanbul-lib-coverage';
import istanbulInstrument from 'istanbul-lib-instrument';
import {createTableReporter} from '../../../benchmarks/createTableReporter.mts';

const require = createRequire(import.meta.url);
require('@babel/register')({
  cwd: path.resolve(import.meta.dirname, '../../..'),
  extensions: ['.ts', '.js'],
});
const {default: CoverageMerger} =
  require('../src/CoverageMerger') as typeof import('../src/CoverageMerger');
const {copyCoverage} =
  require('../../jest-runtime/src/internals/copyCoverage') as typeof import('../../jest-runtime/src/internals/copyCoverage');

const TEST_FILES = 10;

type TestFileCoverage = Record<string, FileCoverageData>;

const getSource = (functionCount: number) =>
  Array.from(
    {length: functionCount},
    (_, i) => `
export function compute${i}(value, options) {
  const doubled = value * 2;
  if (options.negate) {
    return -doubled;
  }
  const label = value > ${i} ? 'large' : 'small';
  return label + doubled;
}
`,
  ).join('');

function getInitialCoverage(moduleCount: number): TestFileCoverage {
  const instrumenter = istanbulInstrument.createInstrumenter({esModules: true});
  const coverage: TestFileCoverage = {};
  for (let i = 0; i < moduleCount; i++) {
    const filename = `/root/src/module${i}.js`;
    instrumenter.instrumentSync(getSource(5 + (i % 11)), filename);
    coverage[filename] = instrumenter.lastFileCoverage();
  }
  return coverage;
}

function getTestFileCoverage(
  initialCoverage: TestFileCoverage,
  testFile: number,
): TestFileCoverage {
  const coverage = copyCoverage(initialCoverage);
  for (const {b, f, s} of Object.values(coverage)) {
    for (const counts of [s, f, ...Object.values(b)] as Array<
      Record<string, number>
    >) {
      for (const key of Object.keys(counts)) {
        counts[key] = (Number(key) + testFile) % 4;
      }
    }
  }
  return coverage;
}

function mergeWithJest([first, ...rest]: Array<TestFileCoverage>) {
  const coverageMap = istanbulCoverage.createCoverageMap({});
  const merger = new CoverageMerger(coverageMap);
  // The total keeps these objects and replaces their counts, so the next
  // iteration needs new ones.
  const firstCopy: CoverageMapData = {};
  for (const [filename, file] of Object.entries(first)) {
    firstCopy[filename] = {...file};
  }
  merger.merge(firstCopy);
  for (const coverage of rest) {
    merger.merge(coverage);
  }
  return coverageMap.toJSON();
}

function mergeWithIstanbul(testFiles: Array<TestFileCoverage>) {
  const coverageMap = istanbulCoverage.createCoverageMap({});
  for (const coverage of testFiles) {
    coverageMap.merge(copyCoverage(coverage));
  }
  return coverageMap.toJSON();
}

function checkMerge(testFiles: Array<TestFileCoverage>) {
  const fileCoverage = istanbulCoverage.createFileCoverage('/file.js');
  const istanbulMerge = mock.method(
    Object.getPrototypeOf(fileCoverage) as typeof fileCoverage,
    'merge',
  );
  const merged = mergeWithJest(testFiles);
  const mergedAgain = mergeWithJest(testFiles);
  assert.strictEqual(istanbulMerge.mock.callCount(), 0);

  const expected = mergeWithIstanbul(testFiles);
  assert.notStrictEqual(istanbulMerge.mock.callCount(), 0);
  istanbulMerge.mock.restore();

  assert.deepStrictEqual(merged, expected);
  assert.deepStrictEqual(mergedAgain, expected);
}

const suite = new Suite({reporter: createTableReporter('ms')});

for (const moduleCount of [50, 500]) {
  const initialCoverage = getInitialCoverage(moduleCount);
  const testFiles = Array.from({length: TEST_FILES}, (_, testFile) =>
    getTestFileCoverage(initialCoverage, testFile),
  );
  assert.deepStrictEqual(copyCoverage(testFiles[0]), testFiles[0]);
  checkMerge(testFiles);

  suite.add(`copy, ${moduleCount} modules`, () => {
    copyCoverage(testFiles[0]);
  });
  suite.add(`merge, ${TEST_FILES} test files, ${moduleCount} modules`, () => {
    mergeWithJest(testFiles);
  });
}

await suite.run();
