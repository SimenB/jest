/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {tmpdir} from 'os';
import * as path from 'path';
import {cleanup, writeFiles} from '../Utils';
import runJest from '../runJest';

const DIR = path.resolve(tmpdir(), 'stdout-for-data-test');

beforeAll(() => {
  cleanup(DIR);
  writeFiles(DIR, {
    '.watchmanconfig': '',
    '__tests__/a.test.js': `
      process.stdout.write('NOISE from a test\\n');
      test('adds', () => { expect(require('../sum')(1, 2)).toBe(3); });
    `,
    '__tests__/b.test.js': `
      process.stdout.write('NOISE from a test\\n');
      test('adds', () => { expect(require('../sum')(2, 2)).toBe(4); });
    `,
    'jest.config.js': `
      console.log('NOISE from the config');
      module.exports = {
        reporters: ['default', '<rootDir>/reporter.js'],
        testEnvironment: 'node',
      };
    `,
    'package.json': '{}',
    'reporter.js': `
      module.exports = class {
        onRunComplete() { console.log('NOISE from a reporter'); }
      };
    `,
    'sum.js': 'module.exports = (a, b) => a + b;',
  });
});
afterAll(() => cleanup(DIR));

test.each([
  {args: ['--runInBand'], name: 'in band'},
  {args: ['--maxWorkers=2'], name: 'in workers'},
])('prints only JSON to stdout with --json $name', ({args}) => {
  const {exitCode, stderr, stdout} = runJest(DIR, ['--json', ...args]);

  expect(JSON.parse(stdout)).toMatchObject({numPassedTests: 2});
  expect(stderr).toContain('NOISE from the config');
  expect(stderr).toContain('NOISE from a test');
  expect(stderr).toContain('NOISE from a reporter');
  expect(exitCode).toBe(0);
});

test.each(['text-summary', 'text-lcov'])(
  'prints only JSON to stdout with the %s coverage reporter',
  coverageReporter => {
    const {stderr, stdout} = runJest(DIR, [
      '--json',
      '--coverage',
      `--coverageReporters=${coverageReporter}`,
    ]);

    expect(JSON.parse(stdout)).toMatchObject({numPassedTests: 2});
    expect(stderr).toMatch(/Coverage summary|end_of_record/);
  },
);

test('prints only the paths to stdout with --listTests', () => {
  const {stderr, stdout} = runJest(DIR, ['--listTests']);

  expect(
    stdout
      .split('\n')
      .map(file => path.basename(file))
      .sort(),
  ).toEqual(['a.test.js', 'b.test.js']);
  expect(stderr).toContain('NOISE from the config');
});

test('prints only the tests to stdout with --collectTests', () => {
  const {stderr, stdout} = runJest(DIR, ['--collectTests']);

  expect(stdout).toContain('adds');
  expect(stdout).not.toContain('NOISE');
  expect(stderr).toContain('NOISE from a test');
});

test('prints only the config to stdout with --showConfig', () => {
  const {stderr, stdout} = runJest(DIR, ['--showConfig']);

  expect(JSON.parse(stdout)).toHaveProperty('globalConfig');
  expect(stderr).toContain('NOISE from the config');
});

test('prints the text-lcov coverage report to stdout without other output of the run', () => {
  const {stderr, stdout} = runJest(DIR, [
    '--coverage',
    '--coverageReporters=text-lcov',
  ]);

  expect(stdout).toMatch(/^SF:sum\.js$/m);
  expect(stdout).not.toContain('NOISE from a');
  expect(stderr).toContain('NOISE from a test');
  expect(stderr).toContain('NOISE from a reporter');
});

test('prints the report to stdout when the JSON goes to a file', () => {
  const {stderr, stdout} = runJest(DIR, [
    '--json',
    '--outputFile=results.json',
  ]);

  expect(stdout).toContain('NOISE from a reporter');
  expect(stdout).toContain('Tests:       2 passed, 2 total');
  expect(stderr).toBe('');
});
