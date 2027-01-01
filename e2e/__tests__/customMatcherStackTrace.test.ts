/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {extractSummary} from '../Utils';
import runJest from '../runJest';

test('works with custom matchers', () => {
  const {stdout} = runJest('custom-matcher-stack-trace', ['sync.test.js']);

  let {rest} = extractSummary(stdout);

  rest = rest
    .split('\n')
    .filter(line => !line.includes('at Error (native)'))
    .join('\n');

  expect(rest).toMatchSnapshot();
});

test('custom async matchers', () => {
  const {stdout} = runJest('custom-matcher-stack-trace', [
    'asynchronous.test.js',
  ]);

  const {rest} = extractSummary(stdout);

  expect(rest).toMatchSnapshot();
});
