/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import component from './component';
import helper from './helper';
import './sideEffect';
import './types';

export default () => {
  console.log('helper:', helper);
  console.log('component:', component);
  console.log('side effect:', globalThis.color);
};
