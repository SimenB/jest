/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {type TestContext, createEmptyTestResult} from '@jest/test-result';
import {makeProjectConfig} from '@jest/test-utils';
import ReplayEvents from '../ReplayEvents';
import type {TestEventListeners} from '../TestRunnerEvents';

const replayConsole = async (options: {
  globalSilent?: boolean;
  projectSilent?: boolean;
}) => {
  const context = {
    config: {...makeProjectConfig(), silent: options.projectSilent},
  } as TestContext;
  const replay = new ReplayEvents({
    contexts: [context],
    joinedRuns: {
      events: [
        {
          result: {
            ...createEmptyTestResult(),
            console: [{message: 'hello', origin: '', type: 'log'}],
            testExecError: undefined,
            testResults: [],
          },
          test: {path: '/a.test.js', project: 0},
          type: 'test-file-result',
        },
      ],
      openHandles: [],
      removedSnapshotFiles: [],
      startTime: 0,
      tests: [],
    },
    silent: options.globalSilent,
    summary: {},
  });
  const onRecordedTestFileResult = jest.fn<
    TestEventListeners['onRecordedTestFileResult']
  >(async () => {});

  await replay.run([], {
    onRecordedTestFileResult,
  } as Partial<TestEventListeners> as TestEventListeners);

  return onRecordedTestFileResult.mock.calls[0][1].console;
};

test('leaves out console output with `silent`', async () => {
  expect(await replayConsole({})).toHaveLength(1);
  expect(await replayConsole({globalSilent: true})).toBeUndefined();
  expect(
    await replayConsole({globalSilent: true, projectSilent: false}),
  ).toHaveLength(1);
});
