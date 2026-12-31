/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import * as fs from 'graceful-fs';
import type {Reporter, ReporterContext} from '@jest/reporters';
import {
  type AggregatedResult,
  type AssertionResult,
  type Test,
  type TestCaseResult,
  type TestContext,
  type TestResult,
  packValue,
} from '@jest/test-result';
import type {Circus, Config} from '@jest/types';
import {isError} from 'jest-util';
import {
  type PackedAssertionResult,
  RUN_FORMAT_VERSION,
  type RunEnding,
  type RunPart,
  type RunRecord,
  type SavedTest,
  type TestSelection,
  getProjectList,
} from './runRecord';
import getVersion from './version';

type RunRecorderOptions = {
  contexts: Array<TestContext>;
  filePath: string;
  globalConfig: Config.GlobalConfig;
};

const getTestSelection = ({
  changedSince,
  findRelatedTests,
  lastCommit,
  nonFlagArgs,
  onlyChanged,
  onlyFailures,
  runTestsByPath,
  testNamePattern,
  testPathPatterns,
}: Config.GlobalConfig): TestSelection => ({
  changedSince,
  findRelatedTests,
  lastCommit,
  nonFlagArgs,
  onlyChanged,
  onlyFailures,
  runTestsByPath,
  testNamePattern,
  testPathPatterns: testPathPatterns.patterns,
});

// Custom runners can leave `failureDetails` out.
const packAssertionResult = <T extends AssertionResult>(
  result: T,
): PackedAssertionResult<T> => ({
  ...result,
  failureDetails: result.failureDetails && packValue(result.failureDetails),
});

/**
 * Saves what the other reporters get. It has to be the first reporter, because
 * the others can change the results.
 */
export default class RunRecorder implements Reporter {
  private readonly _compressedPath: string;
  private readonly _contexts: Array<TestContext>;
  private readonly _filePath: string;
  private readonly _globalConfig: Config.GlobalConfig;
  private readonly _temporaryPath: string;
  private _completedRun?: {
    duration: number;
    removedSnapshotFiles: Array<string>;
  };
  private _file?: number;
  private _writeError?: unknown;

  /** Removes the file of an earlier run. */
  constructor({contexts, filePath, globalConfig}: RunRecorderOptions) {
    this._compressedPath = `${filePath}.tmp`;
    this._contexts = contexts;
    this._filePath = filePath;
    this._globalConfig = globalConfig;
    this._temporaryPath = `${filePath}.records.tmp`;

    fs.rmSync(this._filePath, {force: true});
    this._removeTemporaryFiles();
  }

  /** Throws if the directory cannot be written to. */
  open(): void {
    fs.mkdirSync(path.dirname(this._filePath), {recursive: true});
    this._file = fs.openSync(this._temporaryPath, 'w');
  }

  /** Must be called before the tests run. */
  start(
    tests: Array<Test>,
    {
      changedFiles,
      part,
      sourcesRelatedToTestsInChangedFiles,
    }: Pick<
      ReporterContext,
      'changedFiles' | 'sourcesRelatedToTestsInChangedFiles'
    > & {part?: RunPart},
  ): void {
    const {rootDir, seed, showSeed, updateSnapshot} = this._globalConfig;

    this._write({
      changedFiles: changedFiles && [...changedFiles].sort(),
      formatVersion: RUN_FORMAT_VERSION,
      jestVersion: getVersion(),
      part,
      projects: getProjectList(rootDir, this._contexts),
      rootDir,
      seed,
      showSeed: Boolean(showSeed),
      sourcesRelatedToTestsInChangedFiles:
        sourcesRelatedToTestsInChangedFiles &&
        [...sourcesRelatedToTestsInChangedFiles].sort(),
      startTime: Date.now(),
      testSelection: getTestSelection(this._globalConfig),
      tests: tests.map(test => this._describeTest(test)),
      type: 'header',
      updateSnapshot,
    });
  }

  onTestFileStart(test: Test): void {
    this._write({test: this._describeTest(test), type: 'test-file-start'});
  }

  onTestCaseStart(test: Test, info: Circus.TestCaseStartInfo): void {
    this._write({
      info,
      test: this._describeTest(test),
      type: 'test-case-start',
    });
  }

  onTestCaseResult(test: Test, result: TestCaseResult): void {
    this._write({
      result: packAssertionResult(result),
      test: this._describeTest(test),
      type: 'test-case-result',
    });
  }

  onTestFileResult(test: Test, testResult: TestResult): void {
    this._write({
      result: {
        ...testResult,
        coverage: undefined,
        testExecError:
          testResult.testExecError && packValue(testResult.testExecError),
        testResults: testResult.testResults.map(packAssertionResult),
        v8Coverage: undefined,
      },
      test: this._describeTest(test),
      type: 'test-file-result',
    });
  }

  onRunComplete(
    _testContexts: Set<TestContext>,
    {snapshot, startTime}: AggregatedResult,
  ): void {
    this._completedRun = {
      duration: Date.now() - startTime,
      removedSnapshotFiles: [...(snapshot.filesRemovedList ?? [])],
    };
  }

  /** Until this is called, there is no file. */
  async commit({
    ending,
    openHandles,
  }: {
    ending: RunEnding;
    openHandles: Array<Error>;
  }): Promise<void> {
    if (this._file === undefined || !this._completedRun) {
      return;
    }

    this._append({
      ...this._completedRun,
      ending,
      openHandles: openHandles.map(({message, name, stack}) => ({
        message,
        name,
        stack,
      })),
      type: 'end',
    });
    const file = this._file;
    this._file = undefined;

    try {
      fs.closeSync(file);
      if (this._writeError !== undefined) {
        throw this._writeError;
      }
      await pipeline(
        fs.createReadStream(this._temporaryPath),
        createGzip(),
        fs.createWriteStream(this._compressedPath),
      );
      fs.renameSync(this._compressedPath, this._filePath);
    } catch (error) {
      throw new Error(
        `Could not save the run to ${this._filePath}: ${isError(error) ? error.message : error}`,
        {cause: error},
      );
    } finally {
      this._removeTemporaryFiles();
    }
  }

  /** Has no effect after `commit`. */
  discard(): void {
    if (this._file === undefined) {
      return;
    }

    fs.closeSync(this._file);
    this._file = undefined;
    this._removeTemporaryFiles();
  }

  private _removeTemporaryFiles(): void {
    fs.rmSync(this._temporaryPath, {force: true});
    fs.rmSync(this._compressedPath, {force: true});
  }

  private _describeTest({context, duration, path}: Test): SavedTest {
    return {duration, path, project: this._contexts.indexOf(context)};
  }

  private _write(record: RunRecord): void {
    // With `--bail`, workers can still report results after the run has ended.
    if (!this._completedRun) {
      this._append(record);
    }
  }

  // An error thrown here would be lost, or blamed on the test that is running.
  private _append(record: RunRecord): void {
    if (this._file === undefined || this._writeError !== undefined) {
      return;
    }

    try {
      fs.writeFileSync(this._file, `${JSON.stringify(record)}\n`);
    } catch (error) {
      this._writeError = error;
    }
  }
}
