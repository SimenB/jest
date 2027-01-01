/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import runJest from '../runJest';

test('provides `require.main` set to test suite module', () => {
  const {stdout} = runJest('require-main');
  expect(stdout).not.toMatch('No tests found');
  expect(stdout).toMatch(/PASS __tests__(\/|\\+)loader\.test\.js/);
  expect(stdout).toMatch(/PASS __tests__(\/|\\+)entry-main\.test\.js/);
});
