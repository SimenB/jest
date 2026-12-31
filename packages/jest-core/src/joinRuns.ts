/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type {Test, TestContext} from '@jest/test-result';
import type {RecordedRun} from './readRun';
import type {SavedEvent} from './runRecord';

export type JoinedRuns = {
  /** Those of all runs. */
  changedFiles?: Set<string>;
  /** In the order of the runs. */
  events: Array<SavedEvent>;
  openHandles: Array<Error>;
  /** Those of all runs. */
  removedSnapshotFiles: Array<string>;
  /** Those of all runs. */
  sourcesRelatedToTestsInChangedFiles?: Set<string>;
  /** That of the earliest run. */
  startTime: number;
  /** A test that several runs have is in it several times. */
  tests: Array<Test>;
};

function joinFileLists(
  runs: Array<RecordedRun>,
  key: 'changedFiles' | 'sourcesRelatedToTestsInChangedFiles',
): Set<string> | undefined {
  const lists = runs.map(({header}) => header[key]).filter(Boolean);

  return lists.length > 0 ? new Set(lists.flatMap(list => list!)) : undefined;
}

/** Does not check whether the runs belong together. */
export default function joinRuns(
  runs: Array<RecordedRun>,
  contexts: Array<TestContext>,
): JoinedRuns {
  return {
    changedFiles: joinFileLists(runs, 'changedFiles'),
    events: runs.flatMap(({events}) => events),
    openHandles: runs.flatMap(({end}) =>
      end.openHandles.map(error =>
        Object.assign(new Error(error.message), error),
      ),
    ),
    // Every run looks for obsolete files in the whole project.
    removedSnapshotFiles: [
      ...new Set(runs.flatMap(({end}) => end.removedSnapshotFiles)),
    ],
    sourcesRelatedToTestsInChangedFiles: joinFileLists(
      runs,
      'sourcesRelatedToTestsInChangedFiles',
    ),
    startTime: Math.min(...runs.map(({header}) => header.startTime)),
    tests: runs.flatMap(({header}) =>
      header.tests.map(({duration, path, project}) => ({
        context: contexts[project],
        duration,
        path,
      })),
    ),
  };
}
