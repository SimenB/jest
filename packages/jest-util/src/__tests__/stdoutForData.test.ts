/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {print, redirect, release, reserve} from '../stdoutForData';

const {stderr, stdout} = process;
const {write: originalStderrWrite} = stderr;
const {write: originalStdoutWrite} = stdout;

let stderrText: string;
let stdoutText: string;

beforeEach(() => {
  stderrText = '';
  stdoutText = '';
  stderr.write = (chunk: string | Uint8Array) => {
    stderrText += chunk;
    return false;
  };
  stdout.write = (chunk: string | Uint8Array) => {
    stdoutText += chunk;
    return true;
  };
});

afterEach(() => {
  release();
  stderr.write = originalStderrWrite;
  stdout.write = originalStdoutWrite;
});

test('sends only the data to stdout while it is reserved', () => {
  reserve();
  stdout.write('noise\n');
  print(() => stdout.write('data\n'));
  stdout.write('more noise\n');

  expect(stdoutText).toBe('data\n');
  expect(stderrText).toBe('noise\nmore noise\n');
});

test('keeps stdout reserved after printing the data fails', () => {
  reserve();
  expect(() =>
    print(() => {
      throw new Error('failed');
    }),
  ).toThrow('failed');
  stdout.write('noise\n');

  expect(stdoutText).toBe('');
  expect(stderrText).toBe('noise\n');
});

test('does not ask the writer to wait when stderr is full', () => {
  reserve();

  expect(stdout.write('noise\n')).toBe(true);
});

test('redirects stdout only during the callback', () => {
  redirect(() => stdout.write('report\n'));
  stdout.write('output\n');

  expect(stderrText).toBe('report\n');
  expect(stdoutText).toBe('output\n');
});

test('keeps stdout reserved after a redirect', () => {
  reserve();
  redirect(() => stdout.write('report\n'));
  stdout.write('noise\n');

  expect(stdoutText).toBe('');
  expect(stderrText).toBe('report\nnoise\n');
});

test('gives stdout back after it is reserved twice', () => {
  reserve();
  reserve();
  release();
  stdout.write('output\n');

  expect(stdoutText).toBe('output\n');
  expect(stderrText).toBe('');
});
