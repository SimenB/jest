/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type {Config} from '@jest/types';
import {ValidationError} from 'jest-validate';

const createError = (message: string, comment?: string) =>
  new ValidationError('Validation Error', message, comment);

type SavedParts = NonNullable<Config.GlobalConfig['saveShard']>;

const isSavedPart = (value: string): value is SavedParts[number] =>
  value === 'coverage' || value === 'results';

export function normalizeSaveShard(
  // `--no-saveShard` gives `false`, and callers of `runCLI` can pass `true`.
  value: string | boolean | Array<string | boolean> | undefined,
  collectCoverage: boolean,
): SavedParts | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === false) {
    return [];
  }

  const values = Array.isArray(value) ? value : [value];
  if (values.includes(false)) {
    throw createError('Both --saveShard and --no-saveShard were specified.');
  }

  const everything = collectCoverage ? ['coverage', 'results'] : ['results'];
  const parts = values.flatMap(part =>
    typeof part === 'boolean' || part === '' ? everything : [part],
  );
  const unknownPart = parts.find(part => !isSavedPart(part));
  if (unknownPart !== undefined) {
    throw createError(
      `The --saveShard option takes no value or "results", but received "${unknownPart}".`,
      'Write test paths before the option.\n' +
        'Example usage: jest src --shard=1/3 --saveShard',
    );
  }
  return [...new Set(parts.filter(isSavedPart))].sort();
}

export default function validateShardOptions(
  options: Pick<
    Config.GlobalConfig,
    | 'collectCoverage'
    | 'collectTests'
    | 'listTests'
    | 'replay'
    | 'saveShard'
    | 'shard'
    | 'shardDirectory'
    | 'watch'
    | 'watchAll'
  >,
): void {
  const {replay, saveShard = [], shard} = options;
  const savesShard = saveShard.length > 0;

  if (savesShard && !shard) {
    throw createError(
      'The --saveShard option requires --shard to be specified.',
      'Example usage: jest --shard=1/3 --saveShard',
    );
  }

  if (replay && shard) {
    throw createError(
      'Both --mergeShards and --shard were specified, only one is allowed.',
      'Run every shard first, and merge them in a separate run.',
    );
  }

  if (!savesShard && !replay) {
    if (options.shardDirectory) {
      throw createError(
        'The --shardDirectory option requires --saveShard or --mergeShards to be specified.',
      );
    }
    return;
  }

  if (saveShard.includes('coverage')) {
    throw createError(
      'The --saveShard option does not support coverage yet.',
      'Use --saveShard=results to save only the test results.',
    );
  }

  if (replay && options.collectCoverage) {
    throw createError(
      'The --mergeShards option does not support coverage yet.',
      'Use --coverage=false to merge only the test results.',
    );
  }

  const flag = replay ? '--mergeShards' : '--saveShard';
  for (const key of [
    'collectTests',
    'listTests',
    'watch',
    'watchAll',
  ] as const) {
    if (options[key]) {
      throw createError(
        `Both ${flag} and \`${key}\` were specified, but cannot be used together.`,
      );
    }
  }
}
