/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {pipeline} from 'node:stream';
import {createGunzip} from 'node:zlib';
import * as fs from 'graceful-fs';
import type {TestContext} from '@jest/test-result';
import {
  RUN_FORMAT_VERSION,
  type RunEnd,
  type RunHeader,
  type RunRecord,
  type SavedEvent,
  getProjectList,
} from './runRecord';
import getVersion from './version';

export type RecordedRun = {
  end: RunEnd;
  events: Array<SavedEvent>;
  filePath: string;
  header: RunHeader;
};

/** The message is meant for the user. */
export class RecordedRunError extends Error {
  override name = 'RecordedRunError';
}

function parseRecord(line: string, filePath: string): RunRecord {
  let record: RunRecord | null = null;
  try {
    record = JSON.parse(line);
  } catch {
    // The check below throws the error.
  }

  if (record === null) {
    throw new RecordedRunError(`${filePath} is damaged.`);
  }
  return record;
}

function checkHeader(
  header: RunRecord,
  filePath: string,
  rootDir: string,
  contexts: Array<TestContext>,
): asserts header is RunHeader {
  if (header.type !== 'header') {
    throw new RecordedRunError(`${filePath} was not saved by Jest.`);
  }

  const {formatVersion, jestVersion} = header;
  if (formatVersion !== RUN_FORMAT_VERSION || jestVersion !== getVersion()) {
    throw new RecordedRunError(
      `${filePath} was saved by Jest ${jestVersion} in format ${formatVersion}, but this is Jest ${getVersion()} with format ${RUN_FORMAT_VERSION}.`,
    );
  }

  if (header.rootDir !== rootDir) {
    throw new RecordedRunError(
      `${filePath} was saved in ${header.rootDir}, but this run is in ${rootDir}. ` +
        'Both have to use the same directory.',
    );
  }

  if (
    JSON.stringify(header.projects) !==
    JSON.stringify(getProjectList(rootDir, contexts))
  ) {
    throw new RecordedRunError(
      `The projects of ${filePath} differ from the projects of this run. ` +
        'Use the same config, `--projects`, `--selectProjects` and `--ignoreProjects`.',
    );
  }
}

async function* readLines(filePath: string): AsyncGenerator<string> {
  const content = createGunzip().setEncoding('utf8');
  pipeline(fs.createReadStream(filePath), content, () => {
    // The loop below throws the error.
  });
  let rest = '';

  try {
    for await (const chunk of content) {
      const lines = chunk.split('\n');
      lines[0] = rest + lines[0];
      rest = lines.pop()!;
      yield* lines;
    }
  } catch (error) {
    const {code, message} = error as NodeJS.ErrnoException;
    throw new RecordedRunError(
      code?.startsWith('Z_')
        ? `${filePath} is damaged.`
        : `${filePath} could not be read: ${message}`,
    );
  }

  if (rest) {
    yield rest;
  }
}

/** Throws a `RecordedRunError` if the file does not fit this run. */
export default async function readRun(
  filePath: string,
  {contexts, rootDir}: {contexts: Array<TestContext>; rootDir: string},
): Promise<RecordedRun> {
  let header: RunHeader | undefined;
  let end: RunEnd | undefined;
  const events: Array<SavedEvent> = [];

  for await (const line of readLines(filePath)) {
    const record = parseRecord(line, filePath);

    if (!header) {
      checkHeader(record, filePath, rootDir, contexts);
      header = record;
    } else if (record.type === 'header') {
      throw new RecordedRunError(`${filePath} is damaged.`);
    } else if (record.type === 'end') {
      end = record;
    } else {
      events.push(record);
    }
  }

  if (!header || !end) {
    throw new RecordedRunError(`${filePath} is incomplete.`);
  }

  return {end, events, filePath, header};
}
