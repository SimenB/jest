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

const DIR = path.resolve(tmpdir(), 'use-stderr-test');

beforeEach(() => cleanup(DIR));
afterEach(() => cleanup(DIR));

test('prints the report with failures to stdout by default', () => {
  writeFiles(DIR, {
    '.watchmanconfig': '',
    '__tests__/fail.test.js': "test('fails', () => { expect(1).toBe(2); });",
    '__tests__/pass.test.js': "test('passes', () => {});",
    'package.json': JSON.stringify({jest: {testEnvironment: 'node'}}),
  });

  const {exitCode, stderr, stdout} = runJest(DIR, ['--coverage']);

  expect(stdout).toMatch(/PASS.*pass\.test\.js/);
  expect(stdout).toContain('● fails');
  expect(stdout).toContain('Tests:       1 failed, 1 passed, 2 total');
  expect(stdout).toContain('% Stmts');
  expect(stderr).toBe('');
  expect(exitCode).toBe(1);
});

test('prints the coverage table to stderr with --useStderr', () => {
  writeFiles(DIR, {
    '.watchmanconfig': '',
    '__tests__/pass.test.js': "test('passes', () => {});",
    'package.json': JSON.stringify({jest: {testEnvironment: 'node'}}),
  });

  const {stderr, stdout} = runJest(DIR, ['--useStderr', '--coverage']);

  expect(stderr).toContain('% Stmts');
  expect(stdout).toBe('');
});

test('no tests found message is redirected to stderr', () => {
  writeFiles(DIR, {
    '.watchmanconfig': '',
    'file1.js': 'module.exports = {}',
    'package.json': JSON.stringify({jest: {testEnvironment: 'node'}}),
  });
  let stderr;
  let stdout;

  ({stdout, stderr} = runJest(DIR, ['--useStderr']));
  expect(stdout).toBe('');
  expect(stderr).toMatch('No tests found');

  writeFiles(DIR, {
    '__tests__/test.test.js': "require('../file1'); test('file1', () => {});",
  });

  ({stdout, stderr} = runJest(DIR, ['--useStderr']));
  expect(stdout).toBe('');
  expect(stderr).toMatch(/PASS.*test\.test\.js/);
});
