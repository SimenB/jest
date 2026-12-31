/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('node:fs');
const {inspect} = require('node:util');

const TIMES = new Set([
  'duration',
  'perfStats',
  'startAt',
  'startTime',
  'startedAt',
]);

// How Jest itself runs a test file differs between in band and in a worker, and
// a frame is only `async` if the function that it called has already waited.
const withComparableFrames = text =>
  text
    .split('\n')
    .filter(line => !/^\s*at .*(?:jest-runner|node:internal)/.test(line))
    .map(line => line.replace(/^(\s*at )async /, '$1'))
    .join('\n');

// Shows the values of an error that `inspect` leaves out or prints as a stack.
function describeErrors(value, seen = new Map()) {
  if (typeof value === 'string') {
    return withComparableFrames(value);
  }
  const isError = value instanceof Error;
  if (
    !isError &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) !== '[object Object]'
  ) {
    return value;
  }
  if (seen.has(value)) {
    return seen.get(value);
  }

  const described = Array.isArray(value) ? [] : {isError};
  seen.set(value, described);
  const keys = isError
    ? ['name', 'message', 'stack', 'cause', 'errors', ...Object.keys(value)]
    : Object.keys(value);
  for (const key of keys) {
    described[key] = describeErrors(value[key], seen);
  }
  return described;
}

const describeValue = value =>
  inspect(describeErrors(value), {breakLength: 120, depth: 12, sorted: true});

// Times differ between runs, so only their presence is compared.
const describeTime = value =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(
        Object.entries(value).map(([key, time]) => [key, typeof time]),
      )
    : typeof value;

// JSON has no `undefined`, and a missing property reads the same.
const comparable = value =>
  Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [
        key,
        TIMES.has(key) ? describeTime(entry) : entry,
      ]),
  );

module.exports = class RecordingReporter {
  constructor({rootDir}, options, context) {
    this.calls = {};
    this.created = describeValue({
      changedFiles: context.changedFiles,
      options,
      rootDir,
    });
  }

  onRunStart(results, {showStatus}) {
    this.started = describeValue({...comparable(results), showStatus});
  }

  record(test, hook, value) {
    this.calls[test.path] ??= [];
    this.calls[test.path].push(`${hook} ${describeValue(value)}`);
  }

  recordFileResult({testResults, ...result}) {
    return {...comparable(result), testResults: testResults.map(comparable)};
  }

  onTestFileStart(test) {
    this.record(test, 'onTestFileStart', test.context.config.displayName);
  }

  onTestCaseStart(test, info) {
    this.record(test, 'onTestCaseStart', comparable(info));
  }

  onTestCaseResult(test, result) {
    this.record(test, 'onTestCaseResult', comparable(result));
  }

  onTestFileResult(test, result, {testResults, ...totals}) {
    // The order of the files differs, but not the totals after the last one.
    this.totals = describeValue({
      ...comparable(totals),
      files: testResults.length,
    });
    this.record(test, 'onTestFileResult', {
      ...this.recordFileResult(result),
      project: test.context.config.displayName,
    });
  }

  onRunComplete(testContexts, {testResults, ...results}) {
    const recorded = {
      calls: this.calls,
      complete: describeValue({
        ...comparable(results),
        projects: [...testContexts].map(({config}) => config.rootDir).sort(),
        testResults: testResults
          .map(result => this.recordFileResult(result))
          .sort((a, b) => a.testFilePath.localeCompare(b.testFilePath)),
      }),
      created: this.created,
      started: this.started,
      totals: this.totals,
    };
    fs.writeFileSync('recorded.json', JSON.stringify(recorded));
  }
};
