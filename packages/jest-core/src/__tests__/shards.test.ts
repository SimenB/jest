/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {tmpdir} from 'node:os';
import * as path from 'node:path';
import * as fs from 'graceful-fs';
import {
  type TestContext,
  createEmptyTestResult,
  makeEmptyAggregatedTestResult,
} from '@jest/test-result';
import {makeGlobalConfig, makeProjectConfig} from '@jest/test-utils';
import type {Config} from '@jest/types';
import RunRecorder from '../RunRecorder';
import type {RunEnding} from '../runRecord';
import {describeShard, getShardFile, readShards} from '../shards';

let directory: string;
let contexts: Array<TestContext>;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(tmpdir(), 'jest-shards-'));
  contexts = [{config: makeProjectConfig({rootDir: directory})} as TestContext];
});

afterEach(() => {
  fs.rmSync(directory, {force: true, recursive: true});
});

const getConfig = (
  options: Partial<Config.GlobalConfig> = {},
): Config.GlobalConfig => ({
  ...makeGlobalConfig({rootDir: directory}),
  shardDirectory: directory,
  ...options,
});

type SaveOptions = {
  allTests?: Array<string>;
  changedFiles?: Set<string>;
  duration?: number;
  ending?: RunEnding;
  finishedTests?: Array<string>;
  isShard?: boolean;
  openHandles?: Array<Error>;
  removedSnapshotFiles?: Array<string>;
  shardTests?: Array<string>;
};

const saveShard = async (
  shardIndex: number,
  shardCount: number,
  options: Partial<Config.GlobalConfig> = {},
  {
    allTests = [],
    changedFiles,
    duration = 0,
    ending = 'completed',
    isShard = true,
    openHandles = [],
    removedSnapshotFiles = [],
    shardTests = allTests.filter(
      (_, index) => index % shardCount === shardIndex - 1,
    ),
    finishedTests = shardTests,
  }: SaveOptions = {},
) => {
  const globalConfig = getConfig({
    shard: {shardCount, shardIndex},
    ...options,
  });
  const filePath = getShardFile(globalConfig);
  const getTests = (names: Array<string>) =>
    names.map(name => ({
      context: contexts[0],
      path: path.join(directory, name),
    }));
  const recorder = new RunRecorder({contexts, filePath, globalConfig});
  recorder.open();
  recorder.start(getTests(shardTests), {
    changedFiles,
    part: isShard
      ? describeShard(globalConfig, contexts, {
          allTests: getTests(allTests),
          shardTests: getTests(shardTests),
        })
      : undefined,
  });
  for (const test of getTests(finishedTests)) {
    recorder.onTestFileResult(test, createEmptyTestResult());
  }
  const results = makeEmptyAggregatedTestResult();
  results.snapshot.filesRemovedList = removedSnapshotFiles;
  results.startTime = Date.now() - duration;
  recorder.onRunComplete(new Set(contexts), results);
  await recorder.commit({ending, openHandles});
  return filePath;
};

const read = (options?: Partial<Config.GlobalConfig>) =>
  readShards(getConfig(options), contexts);

test('fails without shards, and names missing, duplicated and mixed ones', async () => {
  await expect(read()).rejects.toThrow(`No shards found in ${directory}`);

  const file = await saveShard(2, 3);
  await expect(read()).rejects.toThrow(
    `Missing shards 1/3, 3/3 in ${directory}`,
  );

  const copy = path.join(directory, 'copy.jsonl.gz');
  fs.copyFileSync(file, copy);
  await expect(read()).rejects.toThrow(
    `The same shard was found more than once:\n  2/3: ${copy}\n  2/3: ${file}`,
  );
  fs.rmSync(copy);

  const other = await saveShard(1, 2);
  await expect(read()).rejects.toThrow(
    `with different shard counts:\n  1/2: ${other}\n  2/3: ${file}`,
  );
});

test('finds shards in subdirectories, also in one with the name of the file', async () => {
  for (const shardIndex of [1, 2]) {
    const file = await saveShard(shardIndex, 2);
    const content = fs.readFileSync(file);
    fs.rmSync(file);
    fs.mkdirSync(file);
    fs.writeFileSync(path.join(file, path.basename(file)), content);
  }

  await expect(read()).resolves.toMatchObject({
    message: 'Merged test results from 2 shards',
  });
});

test('fails for a recorded run that is not a shard', async () => {
  const file = await saveShard(1, 1, {}, {isShard: false});

  await expect(read()).rejects.toThrow(
    `${file} was not saved by \`--saveShard\`.`,
  );
});

test('names the shards that `bail` stopped before the end', async () => {
  const allTests = ['a.js', 'b.js', 'c.js', 'd.js'];
  const bailed = {allTests, ending: 'bailed'} as const;
  await saveShard(1, 2, {}, {allTests});
  await saveShard(2, 2, {}, {...bailed, finishedTests: ['b.js']});
  expect((await read()).bailMessage).toBe(
    'Shard 2/2 is incomplete, because `bail` stopped it.',
  );

  await saveShard(1, 2, {}, {...bailed, finishedTests: ['a.js']});
  expect((await read()).bailMessage).toBe(
    'Shards 1/2, 2/2 are incomplete, because `bail` stopped them.',
  );
});

test('does not call a shard incomplete if its last test file reached `bail`', async () => {
  await saveShard(1, 1, {}, {allTests: ['a.js', 'b.js'], ending: 'bailed'});

  expect((await read()).bailMessage).toBeUndefined();
});

test('fails for an interrupted shard', async () => {
  await saveShard(1, 1, {}, {ending: 'interrupted'});
  await expect(read()).rejects.toThrow(
    'The results of shard 1/1 are incomplete, because the run was interrupted.',
  );
});

test('fails if the shards were split from different lists of tests', async () => {
  await saveShard(1, 2, {}, {allTests: ['a.js', 'b.js']});
  await saveShard(2, 2, {}, {allTests: ['a.js']});
  await expect(read()).rejects.toThrow(
    'Shards 1/2 and 2/2 were split from different lists of tests',
  );

  await saveShard(2, 2, {}, {allTests: ['b.js', 'a.js'], shardTests: ['b.js']});
  await expect(read()).resolves.toBeDefined();
});

test('fails if a test is in no shard or in several', async () => {
  const allTests = ['a.js', 'b.js', 'c.js'];
  await saveShard(1, 2, {}, {allTests, shardTests: ['a.js']});

  await saveShard(2, 2, {}, {allTests, shardTests: ['b.js']});
  await expect(read()).rejects.toThrow('Some tests are in none of the shards');

  await saveShard(2, 2, {}, {allTests, shardTests: allTests});
  await expect(read()).rejects.toThrow('a.js is in shards 1/2 and 2/2');

  await saveShard(2, 2, {}, {allTests, shardTests: ['c.js', 'b.js']});
  await expect(read()).resolves.toBeDefined();
});

test('accepts a test that is in the list twice', async () => {
  const allTests = ['a.js', 'b.js', 'a.js'];
  await saveShard(1, 2, {}, {allTests, shardTests: ['a.js', 'b.js']});
  await saveShard(2, 2, {}, {allTests, shardTests: ['a.js']});

  await expect(read()).resolves.toBeDefined();
});

test.each([
  ['onlyFailures', {onlyFailures: true}],
  ['testNamePattern', {testNamePattern: 'fast'}],
])(
  'fails if the shards ran with a different `%s`',
  async (setting, options) => {
    await saveShard(1, 2, options);
    await saveShard(2, 2);

    await expect(read()).rejects.toThrow(
      `Shards 1/2 and 2/2 ran with a different \`${setting}\``,
    );
  },
);

test('uses the selection of tests of the shards', async () => {
  await saveShard(1, 1, {
    changedSince: undefined,
    findRelatedTests: true,
    nonFlagArgs: ['a.js'],
    testNamePattern: undefined,
  });

  const {globalConfig} = await read({
    changedSince: 'main',
    testNamePattern: 'fast',
  });

  expect(globalConfig).toMatchObject({
    changedSince: undefined,
    findRelatedTests: true,
    nonFlagArgs: ['a.js'],
    testNamePattern: undefined,
  });
});

test('uses `updateSnapshot` only if all shards had the same value', async () => {
  await saveShard(1, 2, {updateSnapshot: 'all'});
  await saveShard(2, 2, {updateSnapshot: 'all'});
  expect((await read()).globalConfig.updateSnapshot).toBe('all');

  await saveShard(2, 2, {updateSnapshot: 'new'});
  expect((await read()).globalConfig.updateSnapshot).toBe('none');
});

test('shows the time of the slowest shard', async () => {
  await saveShard(1, 2, {}, {duration: 50_000});
  await saveShard(2, 2, {}, {duration: 60_000});

  const {runTime} = (await read()).summary;

  expect(runTime).toBeGreaterThanOrEqual(60);
  expect(runTime).toBeLessThan(100);
});

test('joins what the shards saved, in the order of the shards', async () => {
  const allTests = ['a.js', 'b.js'];
  await saveShard(
    2,
    2,
    {seed: 2},
    {
      allTests,
      changedFiles: new Set(['x.js', 'z.js']),
      openHandles: [new Error('TCPSERVERWRAP')],
      removedSnapshotFiles: ['old.snap'],
    },
  );
  await saveShard(
    1,
    2,
    {seed: 1},
    {
      allTests,
      changedFiles: new Set(['x.js', 'y.js']),
      removedSnapshotFiles: ['old.snap', 'older.snap'],
    },
  );

  const {joinedRuns, summary} = await read();

  expect(joinedRuns.changedFiles).toEqual(new Set(['x.js', 'y.js', 'z.js']));
  expect(joinedRuns.openHandles).toEqual([new Error('TCPSERVERWRAP')]);
  expect(joinedRuns.removedSnapshotFiles).toEqual(['old.snap', 'older.snap']);
  expect(joinedRuns.tests).toEqual(
    allTests.map(name => ({
      context: contexts[0],
      duration: undefined,
      path: path.join(directory, name),
    })),
  );
  expect(summary.seed).toBe('1 (shard 1/2), 2 (shard 2/2)');
});
