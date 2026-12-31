/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {tmpdir} from 'node:os';
import * as path from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';
import * as fs from 'graceful-fs';
import {
  type TestContext,
  makeEmptyAggregatedTestResult,
} from '@jest/test-result';
import {makeGlobalConfig, makeProjectConfig} from '@jest/test-utils';
import RunRecorder from '../RunRecorder';
import readRun, {RecordedRunError} from '../readRun';

let directory: string;
let filePath: string;
let contexts: Array<TestContext>;

beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(tmpdir(), 'jest-read-run-'));
  filePath = path.join(directory, 'run.jsonl.gz');
  contexts = [{config: makeProjectConfig({rootDir: directory})} as TestContext];

  const recorder = new RunRecorder({
    contexts,
    filePath,
    globalConfig: makeGlobalConfig({rootDir: directory}),
  });
  recorder.open();
  recorder.start([], {});
  recorder.onRunComplete(new Set(contexts), makeEmptyAggregatedTestResult());
  await recorder.commit({ending: 'completed', openHandles: []});
});

afterEach(() => {
  fs.rmSync(directory, {force: true, recursive: true});
});

const expectError = async (message: string, rootDir = directory) => {
  const error = await readRun(filePath, {contexts, rootDir}).catch(
    (error_: unknown) => error_,
  );
  expect(error).toBeInstanceOf(RecordedRunError);
  expect((error as Error).message).toContain(message);
};

const readContent = () => gunzipSync(fs.readFileSync(filePath)).toString();

test('fails for a file from another Jest version', async () => {
  const [header, ...records] = readContent().split('\n');
  const otherHeader = {...JSON.parse(header), jestVersion: '1.2.3'};
  fs.writeFileSync(
    filePath,
    gzipSync([JSON.stringify(otherHeader), ...records].join('\n')),
  );

  await expectError(`${filePath} was saved by Jest 1.2.3`);
});

test('fails for a file from another directory', async () => {
  const rootDir = path.join(directory, 'other');

  await expectError(
    `${filePath} was saved in ${directory}, but this run is in ${rootDir}.`,
    rootDir,
  );
});

test('fails for a file from a run with other projects', async () => {
  contexts = [...contexts, ...contexts];

  await expectError(`The projects of ${filePath} differ`);
});

test('names a file that is damaged, incomplete or not from Jest', async () => {
  const content = readContent();

  fs.writeFileSync(
    filePath,
    gzipSync(content.slice(0, content.lastIndexOf('{'))),
  );
  await expectError(`${filePath} is incomplete.`);

  fs.writeFileSync(filePath, gzipSync(content).subarray(0, -20));
  await expectError(`${filePath} is damaged.`);

  for (const damaged of ['null\n', '{"type":\n']) {
    fs.writeFileSync(filePath, gzipSync(damaged));
    await expectError(`${filePath} is damaged.`);
  }

  fs.writeFileSync(filePath, gzipSync('{}\n'));
  await expectError(`${filePath} was not saved by Jest.`);
});

test('gives the reason if a file cannot be read', async () => {
  fs.rmSync(filePath);

  await expectError(`${filePath} could not be read: ENOENT`);
});
