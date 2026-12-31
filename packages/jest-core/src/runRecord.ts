/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as path from 'node:path';
import type {
  AssertionResult,
  PackedValue,
  TestCaseResult,
  TestContext,
  TestResult,
} from '@jest/test-result';
import type {Circus, Config} from '@jest/types';

/**
 * A recorded run is a gzipped file with one JSON record per line: the header,
 * the events, and the end. Only the Jest version that wrote it can read it.
 */
export const RUN_FORMAT_VERSION = 1;
export const RUN_FILE_EXTENSION = '.jsonl.gz';

/** `project` is an index into `projects` of the header. */
export type SavedTest = {duration?: number; path: string; project: number};

/** The path is relative to `rootDir`. */
export type ListedTest = [project: number, path: string];

export type PackedAssertionResult<T extends AssertionResult> = Omit<
  T,
  'failureDetails'
> & {failureDetails?: PackedValue};

export type SavedTestResult = Omit<
  TestResult,
  'testExecError' | 'testResults'
> & {
  testExecError?: PackedValue;
  testResults: Array<PackedAssertionResult<AssertionResult>>;
};

/** Filters that the summary and custom reporters can show. */
export type TestSelection = Pick<
  Config.GlobalConfig,
  | 'changedSince'
  | 'findRelatedTests'
  | 'lastCommit'
  | 'nonFlagArgs'
  | 'onlyChanged'
  | 'onlyFailures'
  | 'runTestsByPath'
  | 'testNamePattern'
> & {testPathPatterns: Array<string>};

/** Which part of a larger run this is. */
export type RunPart = {
  shard: NonNullable<Config.GlobalConfig['shard']>;
  /** Of all tests, before they were split. */
  testListHash: string;
  /** The tests of this part, before `--onlyFailures` filters them. */
  tests: Array<ListedTest>;
};

export type RunHeader = {
  changedFiles?: Array<string>;
  formatVersion: number;
  jestVersion: string;
  part?: RunPart;
  projects: Array<{displayName?: string; rootDir: string}>;
  rootDir: string;
  seed: number;
  showSeed: boolean;
  sourcesRelatedToTestsInChangedFiles?: Array<string>;
  startTime: number;
  testSelection: TestSelection;
  tests: Array<SavedTest>;
  type: 'header';
  updateSnapshot: Config.GlobalConfig['updateSnapshot'];
};

export type SavedEvent =
  | {test: SavedTest; type: 'test-file-start'}
  | {
      info: Circus.TestCaseStartInfo;
      test: SavedTest;
      type: 'test-case-start';
    }
  | {
      result: PackedAssertionResult<TestCaseResult>;
      test: SavedTest;
      type: 'test-case-result';
    }
  | {result: SavedTestResult; test: SavedTest; type: 'test-file-result'};

export type RunEnding = 'bailed' | 'completed' | 'interrupted';

export type RunEnd = {
  duration: number;
  ending: RunEnding;
  openHandles: Array<Pick<Error, 'message' | 'name' | 'stack'>>;
  removedSnapshotFiles: Array<string>;
  type: 'end';
};

export type RunRecord = RunHeader | SavedEvent | RunEnd;

export const getProjectList = (
  rootDir: string,
  contexts: Array<TestContext>,
): RunHeader['projects'] =>
  contexts.map(({config}) => ({
    displayName: config.displayName?.name,
    rootDir: path.relative(rootDir, config.rootDir),
  }));
