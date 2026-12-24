/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {createRequire, registerHooks} from 'node:module';
import {isError} from 'jest-util';

const MODULE_PREFIX = 'jest-syntax-check:';
const STOP_SPECIFIER = 'jest-syntax-check-stop:';

const requireModule = createRequire(__filename);
let checkCount = 0;

/**
 * Lets Node compile an ES module without running it. The first import always
 * fails to resolve, which happens after the whole file is parsed and before
 * its other imports are loaded. Compile errors are thrown before that.
 */
export default function findCompileError(
  url: string,
  code: string,
  format: string,
): Error | undefined {
  const hooks = registerHooks({
    load(loadedUrl, context, nextLoad) {
      return loadedUrl.startsWith(MODULE_PREFIX)
        ? {
            format,
            shortCircuit: true,
            source: `import '${STOP_SPECIFIER}';\n${code.replace(/^#!.*/, '')}`,
          }
        : nextLoad(loadedUrl, context);
    },
    resolve(specifier, context, nextResolve) {
      if (specifier === STOP_SPECIFIER) {
        throw new Error('The module was compiled');
      }
      return specifier.startsWith(MODULE_PREFIX)
        ? {format, shortCircuit: true, url: specifier}
        : nextResolve(specifier, context);
    },
  });

  try {
    // The path stays in, since Node refuses to strip types in `node_modules`.
    requireModule(`${MODULE_PREFIX}${checkCount++}${new URL(url).pathname}`);
    return undefined;
  } catch (error) {
    return isError(error) &&
      (error.name === 'SyntaxError' ||
        ('code' in error &&
          error.code === 'ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING'))
      ? error
      : undefined;
  } finally {
    hooks.deregister();
  }
}
