/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Measures `deepCyclicCopy` and `ErrorWithStack`.
 *
 * `deepCyclicCopy` copies `process` for every test file, and it copies test
 * results out of the realm of the test file. The result cases copy one object
 * with that many assertion results, each with its own arrays.
 *
 * `ErrorWithStack` captures a stack for every test, hook and `console` call.
 * The cost grows with the number of frames it captures, so the cases differ in
 * the depth of the stack. A test run raises `Error.stackTraceLimit` to 100,
 * and so does this file.
 *
 * To start the test, build the repo and run:
 *   node --allow-natives-syntax packages/jest-util/__benchmarks__/test.mts
 */

import * as assert from 'node:assert';
import {Suite} from 'bench-node';
import {ErrorWithStack, deepCyclicCopy} from 'jest-util';
import {createTableReporter} from '../../../benchmarks/createTableReporter.mts';

Error.stackTraceLimit = 100;

const suite = new Suite({reporter: createTableReporter('µs')});

suite.add('deepCyclicCopy, process with its prototype', () => {
  const copy = deepCyclicCopy(process, {keepPrototype: true});
  assert.notStrictEqual(copy, process);
  assert.strictEqual(copy.pid, process.pid);
});

function createResult(assertionCount: number) {
  const result = {
    numPassingTests: assertionCount,
    perfStats: {end: 2, runtime: 1, start: 1},
    self: undefined as unknown,
    testFilePath: '/project/__tests__/example.test.js',
    testResults: Array.from({length: assertionCount}, (_, index) => ({
      ancestorTitles: ['example', `group ${index % 10}`],
      duration: index % 7,
      failureMessages: [] as Array<string>,
      fullName: `example group ${index % 10} test ${index}`,
      location: {column: 3, line: index + 1},
      status: 'passed',
      title: `test ${index}`,
    })),
  };
  result.self = result;
  return result;
}

for (const assertionCount of [10, 1000]) {
  const result = createResult(assertionCount);
  suite.add(`deepCyclicCopy, ${assertionCount} assertion results`, () => {
    const copy = deepCyclicCopy(result);
    assert.strictEqual(copy.self, copy);
    assert.notStrictEqual(copy.testResults.at(-1), result.testResults.at(-1));
    assert.strictEqual(
      copy.testResults.at(-1)!.title,
      `test ${assertionCount - 1}`,
    );
  });
}

function callAtDepth<T>(depth: number, callback: () => T): T {
  return depth > 1 ? callAtDepth(depth - 1, callback) : callback();
}

for (const depth of [10, 90]) {
  function callsite() {
    return new ErrorWithStack('message', callsite);
  }

  suite.add(`ErrorWithStack, ${depth} frames`, () => {
    const error = callAtDepth(depth, callsite);
    assert.strictEqual(error.message, 'message');
  });

  suite.add(`ErrorWithStack, ${depth} frames, read the stack`, () => {
    const {stack} = callAtDepth(depth, callsite);
    assert.ok(stack!.includes('callAtDepth'));
    assert.ok(!stack!.includes('callsite'));
  });
}

suite.run();
