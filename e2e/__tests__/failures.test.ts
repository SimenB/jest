/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as path from 'path';
import {extractSummary, runYarnInstall} from '../Utils';
import runJest, {json as runJestJson} from '../runJest';

const dir = path.resolve(__dirname, '../failures');

const normalizeDots = (text: string) => text.replaceAll(/\.+$/gm, '.');

// These snapshots run with both Circus and Jasmine, which format the wrapper
// around non-Error failures differently. Keep the user-facing stack comparable.
function normalizeCircusErrorCauses(text: string) {
  return text.replaceAll(
    /\n {10}at Array\.map \(<anonymous>\)\n\n {4}Cause:\n([\s\S]*?)(?=\n {2}● |$)/g,
    (match, cause: string) => {
      const stackStart = cause.search(/\n {10}(?:\d+ \||at )/);
      return stackStart === -1
        ? match
        : `\n${cause.slice(stackStart + 1).replaceAll(/^ {4}/gm, '')}`;
    },
  );
}

function cleanOutput(stdout: string) {
  const {rest} = extractSummary(stdout);
  return normalizeCircusErrorCauses(
    rest
      .replaceAll(/.*(jest-jasmine2|jest-circus).*\n/g, '')
      .replaceAll('Failed: Object {', 'thrown: Object {'),
  );
}

beforeAll(() => {
  runYarnInstall(dir);
});

test('not throwing Error objects', () => {
  let stdout = runJest(dir, ['throwNumber.test.js']).stdout;
  expect(cleanOutput(stdout)).toMatchSnapshot();
  stdout = runJest(dir, ['throwString.test.js']).stdout;
  expect(cleanOutput(stdout)).toMatchSnapshot();
  stdout = runJest(dir, ['throwObject.test.js']).stdout;
  expect(cleanOutput(stdout)).toMatchSnapshot();
  stdout = runJest(dir, ['assertionCount.test.js']).stdout;
  expect(cleanOutput(stdout)).toMatchSnapshot();
  stdout = runJest(dir, ['duringTests.test.js']).stdout;
  expect(cleanOutput(stdout)).toMatchSnapshot();
  stdout = runJest(dir, ['throwObjectWithStackProp.test.js']).stdout;
  expect(cleanOutput(stdout)).toMatchSnapshot();
});

test('works with node assert', () => {
  const {stdout} = runJest(dir, ['assertionError.test.js']);
  const summary = normalizeDots(cleanOutput(stdout));

  expect(summary).toMatchSnapshot();
});

test('node assert diffs honor --expand', () => {
  // The unchanged keys are printed in full ahead of the diff either way, so
  // only the `Difference:` section tells the two modes apart.
  const diffSection = (stdout: string) =>
    cleanOutput(stdout).split('Difference:').at(-1)!;

  const collapsed = diffSection(
    runJest(dir, ['assertionErrorExpand.test.js']).stdout,
  );
  const expanded = diffSection(
    runJest(dir, ['assertionErrorExpand.test.js', '--expand']).stdout,
  );

  expect(collapsed).toContain('@@');
  expect(collapsed).not.toContain('"key9": 9');

  expect(expanded).not.toContain('@@');
  expect(expanded).toContain('"key9": 9');
});

test('works with assertions in separate files', () => {
  const {stdout} = runJest(dir, ['testMacro.test.js']);

  expect(normalizeDots(cleanOutput(stdout))).toMatchSnapshot();
});

test('works with async failures', () => {
  const {stdout} = runJest(dir, ['asyncFailures.test.js']);

  const rest = cleanOutput(stdout)
    .split('\n')
    .filter(line => !line.includes('packages/expect/build/index.js'))
    .join('\n');

  // Remove replacements when jasmine is gone
  const result = normalizeDots(rest)
    .replace(/.*thrown:.*\n/, '')
    .replace(
      /.*Add a timeout value to this test to increase the timeout, if this is a long-running test. See https:\/\/jestjs.io\/docs\/api#testname-fn-timeout.+/,
      '<REPLACED>',
    )
    .replace(/.*Timeout - Async callback was not.*/, '<REPLACED>');

  expect(result).toMatchSnapshot();
});

test('works with snapshot failures', () => {
  const {stdout} = runJest(dir, ['snapshot.test.js']);

  const result = normalizeDots(cleanOutput(stdout));

  expect(result.slice(0, result.indexOf('Snapshot Summary'))).toMatchSnapshot();
});

test('works with snapshot failures with hint', () => {
  const {stdout} = runJest(dir, ['snapshotWithHint.test.js']);

  const result = normalizeDots(cleanOutput(stdout));

  expect(result.slice(0, result.indexOf('Snapshot Summary'))).toMatchSnapshot();
});

test('works with AggregateError', () => {
  const {stdout} = runJest(dir, ['aggregateError.test.js']);
  const summary = normalizeDots(cleanOutput(stdout));

  expect(summary).toMatchSnapshot();
});

test('works with error with cause', () => {
  const {stdout} = runJest(dir, ['errorWithCause.test.js']);
  const summary = normalizeDots(cleanOutput(stdout));

  expect(summary).toMatchSnapshot();
});

test('works with error with cause thrown outside tests', () => {
  const {stdout} = runJest(dir, ['errorWithCauseInDescribe.test.js']);
  const summary = normalizeDots(cleanOutput(stdout));

  const sanitizedSummary = summary
    .replaceAll(' Suite.f ', ' f ') // added by jasmine runner
    .split('\n')
    .map(line => line.trim()) // jasmine runner does not come with the same indentation
    .join('\n');

  expect(
    // jasmine runner differ from circus one in this case, we just start
    // the comparison when the stack starts to be reported
    sanitizedSummary.slice(sanitizedSummary.indexOf('error during f')),
  ).toMatchSnapshot();
});

test('includes error causes in JSON failureMessages', () => {
  // Stderr cause coverage is handled by snapshot tests above; this assertion
  // targets the structured JSON payload consumed by reporters and integrations.
  const {json} = runJestJson(dir, ['errorWithCause.test.js']);

  const result = json.testResults[0];
  const failureMessages =
    result.assertionResults.flatMap(result => result.failureMessages) ?? [];
  const failureOutput = failureMessages.join('\n');

  expect(failureMessages).toHaveLength(3);
  expect(failureOutput).toContain('[cause]: Error: error during g');
  expect(failureOutput).toContain('[cause]: here is the cause');
});

test('includes AggregateError inner errors in JSON failureMessages', () => {
  const {json} = runJestJson(dir, ['aggregateError.test.js']);

  const result = json.testResults[0];
  const failureMessages =
    result.assertionResults.flatMap(result => result.failureMessages) ?? [];
  const failureOutput = failureMessages.join('\n');

  expect(failureMessages).toHaveLength(2);
  expect(failureOutput).toContain('[errors]: Error: inner A');
  expect(failureOutput).toContain('[errors]: Error: inner B');
  expect(failureOutput).toContain('[errors]: Error: ECONNREFUSED primary');
  expect(failureOutput).toContain('[errors]: Error: ETIMEDOUT replica');
});

test('errors after test has completed', () => {
  const {stderr} = runJest(dir, ['errorAfterTestComplete.test.js']);

  expect(stderr).toMatch(
    /Error(WithStack)?: Caught error after test environment was torn down/,
  );
  expect(stderr).toMatch(/Failed: "fail async"/);
});
