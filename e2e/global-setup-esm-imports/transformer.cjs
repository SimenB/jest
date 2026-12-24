/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

module.exports = {
  process(source, filename, {supportsStaticESM}) {
    if (filename.endsWith('types.tsx')) {
      return {code: ''};
    }

    const code = source
      .replace(/enum Color \{[^}]*\}/, "const Color = {Red: 'red'};")
      .replace(
        "'original'",
        supportsStaticESM
          ? "'transformed as ESM'"
          : "'transformed as CommonJS'",
      );

    return {code: `/* banner */\n${code}`};
  },
};
