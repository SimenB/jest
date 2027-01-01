/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import runJest from '../runJest';

describe('Coverage Report', () => {
  it('outputs coverage report', () => {
    const {stderr} = runJest('coverage-report', ['not-a-valid-test']);

    expect(stderr).toMatch('No tests found');

    expect(stderr).not.toMatch('0 tests passed');
  });
});

describe('File path not found in multi-project scenario', () => {
  it('outputs coverage report', () => {
    const {stderr} = runJest('multi-project-config-root', [
      '--runTestsByPath',
      'not-a-valid-test',
    ]);

    expect(stderr).toMatch('No tests found');
    expect(stderr).toMatch(/0 files checked across 2 projects\./);
  });
});
