/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

let writeToStdout: typeof process.stdout.write | undefined;

/** Sends everything that is written to stdout outside of `print` to stderr. */
export function reserve(): void {
  if (writeToStdout) {
    return;
  }

  const {stderr, stdout} = process;
  const writeToStderr = stderr.write.bind(stderr) as (
    ...args: Array<unknown>
  ) => boolean;
  writeToStdout = stdout.write;
  stdout.write = (...args: Array<unknown>) => {
    writeToStderr(...args);
    // `false` means to wait for `drain`, which stdout does not emit here.
    return true;
  };
}

export function release(): void {
  if (!writeToStdout) {
    return;
  }

  process.stdout.write = writeToStdout;
  writeToStdout = undefined;
}

/** What `callback` writes to stdout goes to stderr. */
export function redirect(callback: () => void): void {
  if (writeToStdout) {
    callback();
    return;
  }

  reserve();
  try {
    callback();
  } finally {
    release();
  }
}

/** What `printData` writes to stdout goes there, also while it is reserved. */
export function print(printData: () => void): void {
  if (!writeToStdout) {
    printData();
    return;
  }

  const {stdout} = process;
  const redirectedWrite = stdout.write;
  stdout.write = writeToStdout;
  try {
    printData();
  } finally {
    stdout.write = redirectedWrite;
  }
}
