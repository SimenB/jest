/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as path from 'node:path';
import type {HasteRegExp} from '../types';

const NODE_MODULES = `${path.sep}node_modules${path.sep}`;

export function buildIgnoreMatcher(
  ignorePattern: HasteRegExp | undefined,
  retainAllFiles: boolean,
): (filePath: string) => boolean {
  return (filePath: string) => {
    const ignoreMatched =
      ignorePattern instanceof RegExp
        ? ignorePattern.test(filePath)
        : ignorePattern && ignorePattern(filePath);
    return (
      Boolean(ignoreMatched) ||
      (!retainAllFiles && filePath.includes(NODE_MODULES))
    );
  };
}

// A match of such a source on a path holds for every longer path. `$`, `\b`
// and a lookahead can match a directory and not the files in it.
const DEPENDS_ON_WHAT_FOLLOWS_RE = /\$|\\b|\(\?[=!]/i;

function matchesEveryPathBelow(source: string): boolean {
  // An escaped backslash before `b` is a Windows path separator.
  return !DEPENDS_ON_WHAT_FOLLOWS_RE.test(source.replaceAll('\\\\', ''));
}

const BACKREFERENCE_RE = /[1-9k]/;

// The parts of the source between each `|` outside a group and a character
// class. With a backreference the parts cannot stand alone, so there are none.
function splitAlternatives(source: string): Array<string> | undefined {
  const alternatives: Array<string> = [];
  let start = 0;
  let groupDepth = 0;
  let inCharacterClass = false;

  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') {
      index++;
      if (BACKREFERENCE_RE.test(source[index])) {
        return undefined;
      }
    } else if (inCharacterClass) {
      inCharacterClass = character !== ']';
    } else if (character === '[') {
      inCharacterClass = true;
    } else if (character === '(') {
      groupDepth++;
    } else if (character === ')') {
      groupDepth--;
    } else if (character === '|' && groupDepth === 0) {
      alternatives.push(source.slice(start, index));
      start = index + 1;
    }
  }

  alternatives.push(source.slice(start));
  return alternatives;
}

/**
 * The alternatives of the pattern whose match on a path holds for every path
 * below it. It can answer for a whole directory, and the full pattern cannot:
 * that one can reject a directory and accept files in it.
 */
export function getPatternForDirectories(
  ignorePattern: HasteRegExp | undefined,
): RegExp | undefined {
  if (!(ignorePattern instanceof RegExp)) {
    return undefined;
  }
  const alternatives = splitAlternatives(ignorePattern.source) ?? [
    ignorePattern.source,
  ];
  const forDirectories = alternatives.filter(matchesEveryPathBelow);
  if (forDirectories.length === alternatives.length) {
    return ignorePattern;
  }
  return forDirectories.length > 0
    ? new RegExp(forDirectories.join('|'), ignorePattern.flags)
    : undefined;
}

// For directory paths that end in a separator. Without a pattern that can
// answer for a whole directory, there is no matcher.
export function buildDirectoryIgnoreMatcher(
  ignorePattern: HasteRegExp | undefined,
): ((directoryPath: string) => boolean) | undefined {
  const pattern = getPatternForDirectories(ignorePattern);
  return pattern && (directoryPath => pattern.test(directoryPath));
}
