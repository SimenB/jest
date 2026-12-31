/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type {MergedSummary} from '@jest/reporters';
import {
  type AssertionResult,
  type SerializableError,
  type Test,
  type TestContext,
  type TestResult,
  unpackValue,
} from '@jest/test-result';
import type {TestEventListeners, TestEventSource} from './TestRunnerEvents';
import type {JoinedRuns} from './joinRuns';
import type {
  PackedAssertionResult,
  SavedTest,
  SavedTestResult,
} from './runRecord';

type ReplayEventsOptions = {
  contexts: Array<TestContext>;
  joinedRuns: JoinedRuns;
  silent?: boolean;
  summary: MergedSummary;
};

const unpackAssertionResult = <T extends AssertionResult>(
  result: PackedAssertionResult<T>,
): T =>
  ({
    ...result,
    failureDetails: result.failureDetails && unpackValue(result.failureDetails),
  }) as unknown as T;

const unpackTestResult = (result: SavedTestResult): TestResult => ({
  ...result,
  testExecError:
    result.testExecError &&
    (unpackValue(result.testExecError) as SerializableError),
  testResults: result.testResults.map(testResult =>
    unpackAssertionResult<AssertionResult>(testResult),
  ),
});

/** Emits the events of recorded runs in place of running the tests. */
export default class ReplayEvents implements TestEventSource {
  readonly recordedRun: NonNullable<TestEventSource['recordedRun']>;
  private readonly _contexts: Array<TestContext>;
  private readonly _joinedRuns: JoinedRuns;
  private readonly _silent?: boolean;

  constructor({contexts, joinedRuns, silent, summary}: ReplayEventsOptions) {
    const {removedSnapshotFiles, startTime} = joinedRuns;

    this.recordedRun = {removedSnapshotFiles, startTime, summary};
    this._contexts = contexts;
    this._joinedRuns = joinedRuns;
    this._silent = silent;
  }

  async run(tests: Array<Test>, listeners: TestEventListeners): Promise<void> {
    const testsByKey = new Map(
      tests.map(test => [
        this._getTestKey(test.path, this._contexts.indexOf(test.context)),
        test,
      ]),
    );
    const findTest = ({path, project}: SavedTest): Test =>
      testsByKey.get(this._getTestKey(path, project)) ?? {
        context: this._contexts[project],
        path,
      };

    for (const event of this._joinedRuns.events) {
      const test = findTest(event.test);

      switch (event.type) {
        case 'test-file-start':
          await listeners.onTestFileStart(test);
          break;
        case 'test-case-start':
          await listeners.onTestCaseStart(
            {context: test.context, path: test.path},
            event.info,
          );
          break;
        case 'test-case-result':
          await listeners.onTestCaseResult(
            {context: test.context, path: test.path},
            unpackAssertionResult(event.result),
          );
          break;
        case 'test-file-result': {
          const testResult = unpackTestResult(event.result);
          if (test.context.config.silent ?? this._silent) {
            testResult.console = undefined;
          }
          await listeners.onRecordedTestFileResult(test, testResult);
          break;
        }
      }
    }
  }

  private _getTestKey(testPath: string, project: number): string {
    return `${project}\0${testPath}`;
  }
}
