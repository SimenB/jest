/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Measures `deepCyclicCopy` with the values that Jest copies:
 *  - test case result: once per test in a worker, and twice in band.
 *  - globals: for each test file, from the `globals` option.
 *  - process: for each test file, to create the `process` object of its
 *    environment.
 *
 * If 1000 objects take clearly more than 100 times as long as 10, a cost grows
 * faster than the number of objects.
 *
 * To start the test, build the repo and run:
 *   node --allow-natives-syntax packages/jest-util/__benchmarks__/test.mts
 */

import * as assert from 'node:assert';
import {Suite} from 'bench-node';
import {deepCyclicCopy} from 'jest-util';
import {createTableReporter} from '../../../benchmarks/createTableReporter.mts';

const suite = new Suite({reporter: createTableReporter('µs')});

const testCaseResult = {
  ancestorTitles: ['math', 'add'],
  duration: 3,
  failing: false,
  failureMessages: [],
  fullName: 'math add returns the sum',
  invocations: 1,
  location: null,
  numPassingAsserts: 2,
  retryMessages: [],
  retryReasons: [],
  startAt: 1_700_000_000_000,
  status: 'passed',
  title: 'returns the sum',
};
assert.deepStrictEqual(deepCyclicCopy(testCaseResult), testCaseResult);
suite.add('test case result', () => {
  const copy = deepCyclicCopy(testCaseResult);
  assert.notStrictEqual(copy.ancestorTitles, testCaseResult.ancestorTitles);
});

const getGlobals = (objectCount: number) => ({
  features: Array.from({length: objectCount}, (_, id) => ({
    enabled: id % 2 === 0,
    id,
    name: `feature ${id}`,
    rollout: {percentage: id % 100, regions: ['eu', 'us']},
  })),
});

for (const objectCount of [10, 1000]) {
  const globals = getGlobals(objectCount);
  assert.deepStrictEqual(deepCyclicCopy(globals), globals);
  suite.add(`globals, ${objectCount} objects`, () => {
    const copy = deepCyclicCopy(globals);
    assert.strictEqual(copy.features.length, objectCount);
    assert.notStrictEqual(copy.features.at(-1), globals.features.at(-1));
  });
}

const processOptions = {
  blacklist: new Set(['env', 'mainModule', '_events']),
  keepPrototype: true,
};
suite.add('process', () => {
  const copy = deepCyclicCopy(process, processOptions);
  assert.notStrictEqual(copy.versions, process.versions);
  assert.strictEqual(copy.versions.node, process.versions.node);
  assert.ok(!Object.hasOwn(copy, 'env'));
});

await suite.run();
