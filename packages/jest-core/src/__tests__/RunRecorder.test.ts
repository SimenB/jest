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
  type Test,
  type TestContext,
  createEmptyTestResult,
  makeEmptyAggregatedTestResult,
} from '@jest/test-result';
import {makeGlobalConfig, makeProjectConfig} from '@jest/test-utils';
import RunRecorder from '../RunRecorder';
import readRun from '../readRun';

let directory: string;
let filePath: string;
let context: TestContext;
let test1: Test;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(tmpdir(), 'jest-run-recorder-'));
  filePath = path.join(directory, 'run.jsonl.gz');
  context = {
    config: makeProjectConfig({rootDir: directory}),
  } as TestContext;
  test1 = {context, path: path.join(directory, 'a.test.js')};
});

afterEach(() => {
  fs.rmSync(directory, {force: true, recursive: true});
});

const createRecorder = (
  options: Parameters<RunRecorder['start']>[1] = {},
): RunRecorder => {
  const recorder = new RunRecorder({
    contexts: [context],
    filePath,
    globalConfig: makeGlobalConfig({rootDir: directory}),
  });
  recorder.open();
  recorder.start([test1], options);
  return recorder;
};

const complete = (recorder: RunRecorder) =>
  recorder.onRunComplete(new Set([context]), makeEmptyAggregatedTestResult());

const read = () => readRun(filePath, {contexts: [context], rootDir: directory});

test('replaces the file of an earlier run only when the run is over', async () => {
  fs.writeFileSync(filePath, 'earlier run');
  const recorder = createRecorder();
  recorder.onTestFileStart(test1);
  complete(recorder);
  expect(fs.existsSync(filePath)).toBe(false);

  await recorder.commit({ending: 'completed', openHandles: []});

  expect(fs.readdirSync(directory)).toEqual(['run.jsonl.gz']);
  await expect(read()).resolves.toMatchObject({
    end: {ending: 'completed'},
    events: [{test: {path: test1.path, project: 0}, type: 'test-file-start'}],
  });
});

test('a failed write fails `commit`, and leaves no file', async () => {
  const recorder = createRecorder();
  recorder.onTestFileResult(test1, {
    ...createEmptyTestResult(),
    // @ts-expect-error: a custom runner can return values that JSON lacks
    leaks: 1n,
  });
  complete(recorder);

  await expect(
    recorder.commit({ending: 'completed', openHandles: []}),
  ).rejects.toThrow(/Could not save the run to .*run\.jsonl\.gz: .*BigInt/);
  expect(fs.readdirSync(directory)).toEqual([]);
});

test('`discard` removes what was recorded, and ignores later results', () => {
  const recorder = createRecorder();
  expect(fs.readdirSync(directory)).toHaveLength(1);

  recorder.discard();
  recorder.onTestFileStart(test1);

  expect(fs.readdirSync(directory)).toEqual([]);
});

test('saves a result as it was when it was reported', async () => {
  const recorder = createRecorder();
  const testResult = {...createEmptyTestResult(), numPassingTests: 1};
  recorder.onTestFileResult(test1, testResult);
  testResult.numPassingTests = 2;
  complete(recorder);
  await recorder.commit({ending: 'completed', openHandles: []});

  const {events} = await read();

  expect(events).toMatchObject([{result: {numPassingTests: 1}}]);
});

test('leaves out a test file that finishes after the end of the run', async () => {
  const recorder = createRecorder();
  complete(recorder);
  recorder.onTestFileResult(test1, createEmptyTestResult());
  await recorder.commit({ending: 'bailed', openHandles: []});

  await expect(read()).resolves.toMatchObject({
    end: {ending: 'bailed'},
    events: [],
  });
});

test('saves the changed files', async () => {
  const recorder = createRecorder({
    changedFiles: new Set(['b.js', 'a.js']),
    sourcesRelatedToTestsInChangedFiles: new Set(['c.js']),
  });
  complete(recorder);
  await recorder.commit({ending: 'completed', openHandles: []});

  await expect(read()).resolves.toMatchObject({
    header: {
      changedFiles: ['a.js', 'b.js'],
      sourcesRelatedToTestsInChangedFiles: ['c.js'],
    },
  });
});
