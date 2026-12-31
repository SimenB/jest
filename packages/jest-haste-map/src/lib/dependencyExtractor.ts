/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type {DependencyExtractor} from '../types';

const NOT_A_DOT = '(?<!\\.\\s*)';
const CAPTURE_STRING_LITERAL = (pos: number) =>
  `([\`'"])([^'"\`]*?)(?:\\${pos})`;
const WORD_SEPARATOR = '\\b';
const LEFT_PARENTHESIS = '\\(';
const RIGHT_PARENTHESIS = '\\)';
const WHITESPACE = '\\s*';
const OPTIONAL_COMMA = '(:?,\\s*)?';

function createRegExp(parts: Array<string>, flags: string) {
  return new RegExp(parts.join(''), flags);
}

function alternatives(...parts: Array<string>) {
  return `(?:${parts.join('|')})`;
}

function functionCallStart(...names: Array<string>) {
  return [
    NOT_A_DOT,
    WORD_SEPARATOR,
    alternatives(...names),
    WHITESPACE,
    LEFT_PARENTHESIS,
    WHITESPACE,
  ];
}

// Whichever starts first wins, so `//` and `/*` in a string start no comment.
// A string is captured, and a comment is not.
const STRING_OR_COMMENT_RE =
  /("[^"\\\n\r]*(?:\\[\s\S][^"\\\n\r]*)*"|'[^'\\\n\r]*(?:\\[\s\S][^'\\\n\r]*)*'|`[^`\\]*(?:\\[\s\S][^`\\]*)*`)|\/\*[\s\S]*?\*\/|\/\/.*/g;

const REQUIRE_OR_DYNAMIC_IMPORT_RE = createRegExp(
  [
    ...functionCallStart('require', 'import'),
    CAPTURE_STRING_LITERAL(1),
    WHITESPACE,
    OPTIONAL_COMMA,
    RIGHT_PARENTHESIS,
  ],
  'g',
);

const IMPORT_OR_EXPORT_RE = createRegExp(
  [
    '\\b(?:import|export)\\s+(?!type(?:of)?\\s+)(?:[^\'"]+\\s+from\\s+)?',
    CAPTURE_STRING_LITERAL(1),
  ],
  'g',
);

const JEST_EXTENSIONS_RE = createRegExp(
  [
    ...functionCallStart(
      'jest\\s*\\.\\s*(?:requireActual|requireMock|createMockFromModule)',
    ),
    CAPTURE_STRING_LITERAL(1),
    WHITESPACE,
    OPTIONAL_COMMA,
    RIGHT_PARENTHESIS,
  ],
  'g',
);

function addDependencies(
  dependencies: Set<string>,
  code: string,
  pattern: RegExp,
): void {
  for (const match of code.matchAll(pattern)) {
    dependencies.add(match[2]);
  }
}

export const extractor: DependencyExtractor = {
  extract(code) {
    const dependencies = new Set<string>();
    const withoutComments = code.replaceAll(STRING_OR_COMMENT_RE, '$1');

    addDependencies(dependencies, withoutComments, IMPORT_OR_EXPORT_RE);
    addDependencies(
      dependencies,
      withoutComments,
      REQUIRE_OR_DYNAMIC_IMPORT_RE,
    );
    addDependencies(dependencies, withoutComments, JEST_EXTENSIONS_RE);

    return dependencies;
  },
};
