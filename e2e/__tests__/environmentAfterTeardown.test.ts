/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {skipSuiteOnJasmine} from '@jest/test-utils';
import runJest from '../runJest';

skipSuiteOnJasmine();

test('prints useful error for environment methods after test is done w/o `waitForUnhandledRejections`', () => {
  const {stderr} = runJest('environment-after-teardown');
  const interestingLines = stderr.trim().split('\n').slice(0, 9).join('\n');

  expect(interestingLines).toMatchSnapshot();
  expect(stderr.trim().split('\n', 1)[0]).toBe(
    'ReferenceError: You are trying to access a property or method of the Jest environment after it has been torn down. From __tests__/afterTeardown.test.js.',
  );
});

test('prints useful error for environment methods after test is done w/ `waitForUnhandledRejections`', () => {
  const {stdout} = runJest('environment-after-teardown', [
    '--waitForUnhandledRejections',
  ]);
  const interestingLines = stdout.split('\n').slice(5, 14).join('\n');

  expect(interestingLines).toMatchSnapshot();
  expect(stdout.split('\n', 6)[5]).toMatch(
    'ReferenceError: You are trying to access a property or method of the Jest environment outside of the scope of the test code.',
  );
});
