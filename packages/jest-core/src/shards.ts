/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {createHash} from 'node:crypto';
import * as path from 'node:path';
import * as fs from 'graceful-fs';
import {TestPathPatterns} from '@jest/pattern';
import type {MergedSummary} from '@jest/reporters';
import type {Test, TestContext} from '@jest/test-result';
import type {Config} from '@jest/types';
import {invariant, pluralize} from 'jest-util';
import joinRuns, {type JoinedRuns} from './joinRuns';
import readRun, {type RecordedRun, RecordedRunError} from './readRun';
import {
  type ListedTest,
  RUN_FILE_EXTENSION,
  type RunHeader,
  type RunPart,
} from './runRecord';

const SPLIT_HINT =
  'The tests have to be split in the same way on every machine. With a custom `testSequencer`, check its `shard` method.';

type Shard = RecordedRun & {header: RunHeader & {part: RunPart}};

export type MergedShards = {
  /** Set if `bail` stopped a shard before all its tests had a result. */
  bailMessage?: string;
  /** The current config, with the settings that the shards decide. */
  globalConfig: Config.GlobalConfig;
  joinedRuns: JoinedRuns;
  message: string;
  summary: MergedSummary;
};

const hashTestList = (tests: Array<ListedTest>): string =>
  createHash('sha256')
    .update(
      tests
        .map(test => JSON.stringify(test))
        .sort()
        .join('\n'),
    )
    .digest('hex');

export function getShardFile({
  shard,
  shardDirectory,
}: Config.GlobalConfig): string {
  invariant(shard && shardDirectory);

  return path.join(
    shardDirectory,
    `shard-${shard.shardIndex}-${shard.shardCount}${RUN_FILE_EXTENSION}`,
  );
}

export function describeShard(
  {rootDir, shard}: Config.GlobalConfig,
  contexts: Array<TestContext>,
  {allTests, shardTests}: {allTests: Array<Test>; shardTests: Array<Test>},
): RunPart {
  invariant(shard);
  const listTests = (tests: Array<Test>) =>
    tests.map<ListedTest>(test => [
      contexts.indexOf(test.context),
      path.relative(rootDir, test.path),
    ]);

  return {
    shard,
    testListHash: hashTestList(listTests(allTests)),
    tests: listTests(shardTests),
  };
}

const getShardName = ({header}: Shard) =>
  `${header.part.shard.shardIndex}/${header.part.shard.shardCount}`;

const listNames = (names: Array<string>) =>
  `${names.length === 1 ? 'shard' : 'shards'} ${names.join(', ')}`;

const listShards = (shards: Array<Shard>) =>
  shards.map(shard => `  ${getShardName(shard)}: ${shard.filePath}`).join('\n');

function isShard(run: RecordedRun): run is Shard {
  return run.header.part !== undefined;
}

function checkShardNumbers(shards: Array<Shard>, directory: string) {
  const {shardCount} = shards[0].header.part.shard;

  if (shards.some(({header}) => header.part.shard.shardCount !== shardCount)) {
    throw new RecordedRunError(
      `The shards are from runs with different shard counts:\n${listShards(shards)}`,
    );
  }

  const duplicates = shards.filter(shard =>
    shards.some(
      other => other !== shard && getShardName(other) === getShardName(shard),
    ),
  );
  if (duplicates.length > 0) {
    throw new RecordedRunError(
      `The same shard was found more than once:\n${listShards(duplicates)}`,
    );
  }

  const savedIndexes = new Set(
    shards.map(({header}) => header.part.shard.shardIndex),
  );
  const missing = Array.from(
    {length: shardCount},
    (_, index) => index + 1,
  ).filter(index => !savedIndexes.has(index));
  if (missing.length > 0) {
    throw new RecordedRunError(
      `Missing ${listNames(missing.map(index => `${index}/${shardCount}`))} in ${directory}.\n` +
        'A shard is not saved if its run ended with an error, for example in `globalTeardown`, or if it found no tests without `--passWithNoTests`.',
    );
  }
}

function checkTestLists([first, ...others]: Array<Shard>) {
  const mismatch = others.find(
    ({header}) => header.part.testListHash !== first.header.part.testListHash,
  );

  if (mismatch) {
    throw new RecordedRunError(
      `Shards ${getShardName(first)} and ${getShardName(mismatch)} were split from different lists of tests, so some tests can be missing. ` +
        'Run every shard on the same commit, with the same config and the same selection of tests.',
    );
  }
}

// A custom sequencer can split the same list differently on every machine.
function checkShardTests(shards: Array<Shard>) {
  const allTests = shards.flatMap(({header}) => header.part.tests);
  // A test can be in the list twice, for example with `--runTestsByPath`
  if (hashTestList(allTests) === shards[0].header.part.testListHash) {
    return;
  }

  const shardsByTest = new Map<string, Shard>();

  for (const shard of shards) {
    for (const test of shard.header.part.tests) {
      const key = JSON.stringify(test);
      const other = shardsByTest.get(key);
      if (other) {
        throw new RecordedRunError(
          `${test[1]} is in shards ${getShardName(other)} and ${getShardName(shard)}. ${SPLIT_HINT}`,
        );
      }
      shardsByTest.set(key, shard);
    }
  }

  throw new RecordedRunError(
    `Some tests are in none of the shards. ${SPLIT_HINT}`,
  );
}

// These filters apply after the split, so the lists of tests are the same.
function checkTestSelection([first, ...others]: Array<Shard>) {
  for (const setting of ['onlyFailures', 'testNamePattern'] as const) {
    const mismatch = others.find(
      ({header}) =>
        header.testSelection[setting] !== first.header.testSelection[setting],
    );

    if (mismatch) {
      throw new RecordedRunError(
        `Shards ${getShardName(first)} and ${getShardName(mismatch)} ran with a different \`${setting}\`, so some tests can be missing. ` +
          'Run every shard with the same selection of tests.',
      );
    }
  }
}

function checkEndings(shards: Array<Shard>) {
  const interrupted = shards.filter(({end}) => end.ending === 'interrupted');

  if (interrupted.length > 0) {
    throw new RecordedRunError(
      `The results of ${listNames(interrupted.map(getShardName))} are incomplete, because the run was interrupted.`,
    );
  }
}

/** Throws a `RecordedRunError` unless the runs are all shards of one split. */
export function checkShardPartition(
  runs: Array<RecordedRun>,
  directory: string,
): asserts runs is Array<Shard> {
  const other = runs.find(run => !isShard(run));
  if (other) {
    throw new RecordedRunError(
      `${other.filePath} was not saved by \`--saveShard\`.`,
    );
  }

  const shards = runs.filter(isShard);
  checkShardNumbers(shards, directory);
  checkTestLists(shards);
  checkShardTests(shards);
  checkTestSelection(shards);
  checkEndings(shards);
}

function findShardFiles(directory: string): Array<string> {
  if (!fs.existsSync(directory)) {
    return [];
  }

  return (
    fs
      .readdirSync(directory, {encoding: 'utf8', recursive: true})
      .filter(name => name.endsWith(RUN_FILE_EXTENSION))
      .sort()
      .map(name => path.join(directory, name))
      // A downloaded artifact can be a directory with the name of its file.
      .filter(
        filePath =>
          !fs.statSync(filePath, {throwIfNoEntry: false})?.isDirectory(),
      )
  );
}

// The last test file of a shard can also reach the limit of `bail`.
const hasMissingResults = ({events, header}: Shard) =>
  events.filter(({type}) => type === 'test-file-result').length <
  header.tests.length;

function describeBailedShards(shards: Array<Shard>): string | undefined {
  const names = shards
    .filter(shard => shard.end.ending === 'bailed' && hasMissingResults(shard))
    .map(getShardName);

  if (names.length === 0) {
    return undefined;
  }
  return names.length === 1
    ? `Shard ${names[0]} is incomplete, because \`bail\` stopped it.`
    : `Shards ${names.join(', ')} are incomplete, because \`bail\` stopped them.`;
}

function describeSeeds(shards: Array<Shard>): number | string {
  const seeds = new Set(shards.map(({header}) => header.seed));

  return seeds.size === 1
    ? shards[0].header.seed
    : shards
        .map(shard => `${shard.header.seed} (shard ${getShardName(shard)})`)
        .join(', ');
}

function mergeGlobalConfig(
  globalConfig: Config.GlobalConfig,
  shards: Array<Shard>,
): Config.GlobalConfig {
  const {seed, testSelection, updateSnapshot} = shards[0].header;

  return Object.freeze({
    ...globalConfig,
    ...testSelection,
    // JSON drops `undefined`, but a filter of only the merge has no effect
    changedSince: testSelection.changedSince,
    seed,
    showSeed: shards.some(({header}) => header.showSeed),
    testNamePattern: testSelection.testNamePattern,
    testPathPatterns: new TestPathPatterns(testSelection.testPathPatterns),
    updateSnapshot: shards.every(
      ({header}) => header.updateSnapshot === updateSnapshot,
    )
      ? updateSnapshot
      : 'none',
  });
}

/** Throws a `RecordedRunError` if the shards cannot be merged. */
export async function readShards(
  globalConfig: Config.GlobalConfig,
  contexts: Array<TestContext>,
): Promise<MergedShards> {
  const {rootDir, shardDirectory} = globalConfig;
  invariant(shardDirectory);

  const filePaths = findShardFiles(shardDirectory);
  if (filePaths.length === 0) {
    throw new RecordedRunError(
      `No shards found in ${shardDirectory}. Run every shard with \`--saveShard\` first.`,
    );
  }

  const shards = await Promise.all(
    filePaths.map(filePath => readRun(filePath, {contexts, rootDir})),
  );
  checkShardPartition(shards, shardDirectory);
  shards.sort(
    (a, b) => a.header.part.shard.shardIndex - b.header.part.shard.shardIndex,
  );

  return {
    bailMessage: describeBailedShards(shards),
    globalConfig: mergeGlobalConfig(globalConfig, shards),
    joinedRuns: joinRuns(shards, contexts),
    message: `Merged test results from ${pluralize('shard', shards.length)}`,
    summary: {
      runTime: Math.max(...shards.map(({end}) => end.duration)) / 1000,
      seed: describeSeeds(shards),
    },
  };
}
