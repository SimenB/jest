/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {setFlagsFromString} from 'node:v8';
import {runInNewContext} from 'node:vm';
import {afterEach, beforeEach, expect, jest, test} from '@jest/globals';
import {jestExpect} from '@jest/expect';
import type {Circus, Global} from '@jest/types';
import {
  afterAll as circusAfterAll,
  afterEach as circusAfterEach,
  beforeAll as circusBeforeAll,
  beforeEach as circusBeforeEach,
  describe as circusDescribe,
  test as circusTest,
} from '../index';
import {setStackFormatter} from '../definitionStacks';
import run from '../run';
import {
  addEventHandler,
  getState,
  removeEventHandler,
  resetState,
} from '../state';
import {RETRY_TIMES} from '../types';

let originalRetryTimes: unknown;

beforeEach(() => {
  resetState();
  originalRetryTimes = (globalThis as Global.Global)[RETRY_TIMES];
  (globalThis as Global.Global)[RETRY_TIMES] = '1';
});

afterEach(() => {
  if (originalRetryTimes === undefined) {
    Reflect.deleteProperty(globalThis, RETRY_TIMES);
  } else {
    (globalThis as Global.Global)[RETRY_TIMES] = originalRetryTimes;
  }
});

test('only attaches beforeAll errors to runnable tests', async () => {
  const error = new Error('setup failed');
  circusBeforeAll(() => {
    throw error;
  });
  circusTest('first', () => {});
  circusTest.skip('skipped', () => {});
  circusDescribe('nested', () => {
    circusTest.todo('later');
    circusTest('second', () => {});
  });

  const {testResults} = await run();

  expect(testResults).toMatchObject([
    {errorsDetailed: [error], status: 'done'},
    {errorsDetailed: [], status: 'skip'},
    {errorsDetailed: [], status: 'todo'},
    {errorsDetailed: [error], status: 'done'},
  ]);
});

test('respects focus, skipped blocks and name filters when reporting beforeAll errors', async () => {
  getState().testNamePattern = /selected/;
  const error = new Error('setup failed');
  circusBeforeAll(() => {
    throw error;
  });
  circusTest.only('selected', () => {});
  circusTest.only('filtered out', () => {});
  circusTest('selected but unfocused', () => {});
  circusTest.todo('selected todo');
  circusTest.todo('filtered todo');
  circusDescribe.skip('skipped block', () => {
    circusTest.only('selected', () => {});
  });

  const {testResults} = await run();

  expect(testResults).toMatchObject([
    {errorsDetailed: [error], status: 'done'},
    {errorsDetailed: [], status: 'skip'},
    {errorsDetailed: [], status: 'skip'},
    {errorsDetailed: [], status: 'todo'},
    {errorsDetailed: [], status: 'skip'},
    {errorsDetailed: [error], status: 'done'},
  ]);
});

test('keeps suppressed beforeAll errors off skipped tests during describe retries', async () => {
  const {describeRetryOptions, rootDescribeBlock} = getState();
  describeRetryOptions.set(rootDescribeBlock, {
    logErrorsBeforeRetry: true,
    numRetries: 1,
  });
  const error = new Error('setup failed');
  circusBeforeAll(() => {
    jestExpect.getState().suppressedErrors.push(error);
  });
  circusTest('active', () => {});
  circusTest.skip('skipped', () => {});

  const {testResults} = await run();

  expect(testResults).toMatchObject([
    {errorsDetailed: [error], retryReasonsDetailed: [error]},
    {errorsDetailed: [], retryReasonsDetailed: [], status: 'skip'},
  ]);
});

test('skips beforeAll and afterAll when there are only todo tests', async () => {
  const hook = jest.fn<() => void>();
  circusBeforeAll(hook);
  circusAfterAll(hook);
  circusDescribe('nested', () => {
    circusTest.todo('later');
  });

  const {testResults} = await run();

  expect(hook).not.toHaveBeenCalled();
  expect(testResults).toMatchObject([{status: 'todo'}]);
});

test('expect state exposes the same test entry across retries', async () => {
  const observedNames: Array<string | undefined> = [];
  const observedIdentities: Array<object | undefined> = [];
  let attempts = 0;

  circusTest('retried test', () => {
    attempts++;
    const expectState = jestExpect.getState();
    observedNames.push(expectState.currentConcurrentTestName?.());
    observedIdentities.push(expectState.currentTestIdentity?.());
    if (attempts === 1) {
      throw new Error('retry');
    }
  });

  const testEntry = getState().rootDescribeBlock
    .children[0] as Circus.TestEntry;
  const result = await run();

  expect(result.testResults).toHaveLength(1);
  expect(result.testResults[0].status).toBe('done');
  expect(attempts).toBe(2);
  expect(observedNames).toEqual(['retried test', 'retried test']);
  expect(observedIdentities).toEqual([testEntry, testEntry]);
  expect(jestExpect.getState().currentConcurrentTestName?.()).toBeUndefined();
  expect(jestExpect.getState().currentTestIdentity?.()).toBeUndefined();
});

test('expect state exposes test identities to tests and each hooks', async () => {
  const observed: Array<[string, object | undefined]> = [];
  const recordIdentity = (name: string) => {
    observed.push([name, jestExpect.getState().currentTestIdentity?.()]);
  };

  circusDescribe('suite', () => {
    circusBeforeAll(() => {
      recordIdentity('beforeAll');
    });
    circusBeforeEach(() => {
      recordIdentity('beforeEach');
    });
    circusTest('test', () => {
      recordIdentity('test');
    });
    circusAfterEach(() => {
      recordIdentity('afterEach');
    });
    circusAfterAll(() => {
      recordIdentity('afterAll');
    });
  });

  const describeBlock = getState().rootDescribeBlock
    .children[0] as Circus.DescribeBlock;
  const testEntry = describeBlock.children.find(
    child => child.type === 'test',
  ) as Circus.TestEntry;

  await run();

  expect(observed).toEqual([
    ['beforeAll', undefined],
    ['beforeEach', testEntry],
    ['test', testEntry],
    ['afterEach', testEntry],
    ['afterAll', undefined],
  ]);
  expect(jestExpect.getState().currentTestIdentity?.()).toBeUndefined();
});

async function collectGarbage() {
  // A `WeakRef` keeps its target alive until the current job ends.
  await new Promise(resolve => setImmediate(resolve));

  const isGarbageCollectorHidden = globalThis.gc == null;
  setFlagsFromString('--expose-gc');
  runInNewContext('gc')();
  if (isGarbageCollectorHidden) {
    setFlagsFromString('--no-expose-gc');
  }
}

test('releases what a describe block closes over when the block finishes', async () => {
  const fixtures: Array<WeakRef<object>> = [];
  let retainedFixtures: Array<object | undefined> = [];

  circusDescribe('outer', () => {
    circusDescribe('uses a fixture', () => {
      let fixture: object;
      circusBeforeAll(() => {
        fixture = {};
        fixtures.push(new WeakRef(fixture));
      });
      circusTest('test', () => {
        expect(fixture).toBeDefined();
      });
    });
    circusTest('later test', async () => {
      await collectGarbage();
      retainedFixtures = fixtures.map(fixture => fixture.deref());
    });
  });

  const result = await run();

  expect(result.testResults.flatMap(({errors}) => errors)).toEqual([]);
  expect(retainedFixtures).toEqual([undefined]);
});

test('releases what tests and hooks in a nested describe use', async () => {
  let fixtureReference!: WeakRef<object>;
  let retainedFixture: object | undefined;

  circusDescribe('uses a fixture', () => {
    let fixture: object;
    circusBeforeAll(() => {
      fixture = {};
      fixtureReference = new WeakRef(fixture);
    });
    circusDescribe('nested', () => {
      circusBeforeEach(() => {
        expect(fixture).toBeDefined();
      });
      circusTest('test', () => {
        expect(fixture).toBeDefined();
      });
    });
  });
  circusTest('later test', async () => {
    await collectGarbage();
    retainedFixture = fixtureReference.deref();
  });

  const result = await run();

  expect(result.testResults.flatMap(({errors}) => errors)).toEqual([]);
  expect(retainedFixture).toBeUndefined();
});

test('ignores a stack formatter from a test that throws', async () => {
  const originalFormatter = Object.getOwnPropertyDescriptor(
    Error,
    'prepareStackTrace',
  );
  circusDescribe('describe', () => {
    circusDescribe('nested', () => {
      circusTest('test', () => {
        Error.prepareStackTrace = () => {
          throw new Error('formatter');
        };
      });
    });
  });

  let result: Circus.RunResult;
  try {
    result = await run();
  } finally {
    if (originalFormatter) {
      Object.defineProperty(Error, 'prepareStackTrace', originalFormatter);
    } else {
      Reflect.deleteProperty(Error, 'prepareStackTrace');
    }
  }

  expect(result.testResults).toEqual([
    expect.objectContaining({errors: [], status: 'done'}),
  ]);
});

test('shortens the stacks of nested tests and hooks that no failure uses', async () => {
  const pass = () => {};
  const fail = () => {
    throw new Error('failure');
  };
  const defineNested = (
    name: string,
    testFn: () => void,
    hookFn: () => void,
  ) => {
    circusDescribe(name, () => {
      circusDescribe('nested', () => {
        circusAfterAll(hookFn);
        circusTest('test', testFn);
      });
    });
  };
  defineNested('passes', pass, pass);
  defineNested('test fails', fail, pass);
  defineNested('hook fails', pass, fail);

  setStackFormatter((error, frames) =>
    [error.name, ...frames.map(frame => frame.getFileName())].join('\n'),
  );
  try {
    await run();
  } finally {
    setStackFormatter(undefined);
  }

  const countFrames = (error: Error) => error.stack!.split('\n').length - 1;
  const [passed, failedTest, failedHook] =
    getState().rootDescribeBlock.children.map(child => {
      const nested = (child as Circus.DescribeBlock)
        .children[0] as Circus.DescribeBlock;
      const nestedTest = nested.children[0] as Circus.TestEntry;
      return {
        hook: countFrames(nested.hooks[0].asyncError),
        test: countFrames(nestedTest.asyncError),
      };
    });
  expect(passed).toEqual({hook: 10, test: 10});
  expect(failedTest.test).toBeGreaterThan(10);
  expect(failedTest.hook).toBeGreaterThan(10);
  expect(failedHook.hook).toBeGreaterThan(10);
});

test('event handlers get test and hook functions until the describe block finishes', async () => {
  const testFn = () => {};
  const hookFn = () => {};
  circusDescribe('describe', () => {
    circusBeforeAll(hookFn);
    circusTest('test', testFn);
  });
  const describeBlock = getState().rootDescribeBlock
    .children[0] as Circus.DescribeBlock;
  const testEntry = describeBlock.children[0] as Circus.TestEntry;
  const [hook] = describeBlock.hooks;

  const functionsByEvent: Record<string, Array<unknown>> = {};
  const handler: Circus.EventHandler = ({name}) => {
    if (name === 'test_start' || name === 'run_finish') {
      functionsByEvent[name] = [testEntry.fn, hook.fn];
    }
  };
  addEventHandler(handler);
  try {
    await run();
  } finally {
    removeEventHandler(handler);
  }

  expect(functionsByEvent).toEqual({
    run_finish: [undefined, undefined],
    test_start: [testFn, hookFn],
  });
});

test('a focused test in a skipped describe runs with the hooks around it', async () => {
  const calls: Array<string> = [];
  const record = (name: string) => () => {
    calls.push(name);
  };
  circusDescribe.skip('skipped', () => {
    circusBeforeAll(record('beforeAll'));
    circusBeforeEach(record('beforeEach'));
    circusAfterEach(record('afterEach'));
    circusAfterAll(record('afterAll'));
    circusTest('unfocused', record('unfocused'));
    circusTest.only('focused', record('focused'));
    circusTest.todo('todo');
    circusDescribe('without focus', () => {
      circusBeforeAll(record('beforeAll without focus'));
      circusTest('nested', record('nested'));
      circusAfterAll(record('afterAll without focus'));
    });
  });
  circusTest('sibling', record('sibling'));

  const {testResults} = await run();

  expect(calls).toEqual([
    'beforeAll',
    'beforeEach',
    'focused',
    'afterEach',
    'afterAll',
  ]);
  expect(testResults.map(({status}) => status)).toEqual([
    'skip',
    'done',
    'skip',
    'skip',
    'skip',
  ]);
});

test('a focused describe in a skipped describe runs with the hooks around it', async () => {
  const calls: Array<string> = [];
  const record = (name: string) => () => {
    calls.push(name);
  };
  circusDescribe.skip('skipped', () => {
    circusBeforeAll(record('beforeAll'));
    circusBeforeEach(record('beforeEach'));
    circusAfterEach(record('afterEach'));
    circusAfterAll(record('afterAll'));
    circusDescribe.only('focused', () => {
      circusTest('test', record('test'));
    });
  });

  await run();

  expect(calls).toEqual([
    'beforeAll',
    'beforeEach',
    'test',
    'afterEach',
    'afterAll',
  ]);
});

const pass = () => {};
const fail = () => {
  throw new Error('fail');
};

test.each<{define: () => void; expected: Array<string>; name: string}>([
  {
    define: () => {
      circusDescribe.skip('skipped', () => {
        circusDescribe('nested', () => {
          circusTest.only('focused', pass);
          circusTest('unfocused', pass);
        });
      });
      circusTest('sibling', pass);
    },
    expected: ['focused'],
    name: 'test.only in a describe in describe.skip',
  },
  {
    define: () => {
      circusDescribe.only('only', () => {
        circusDescribe.skip('skipped', () => {
          circusTest.only('focused', pass);
          circusTest('unfocused', pass);
        });
        circusTest('in describe.only', pass);
      });
      circusTest('sibling', pass);
    },
    expected: ['focused', 'in describe.only'],
    name: 'test.only in describe.skip in describe.only',
  },
  {
    define: () => {
      circusDescribe.skip('skipped', () => {
        circusTest.only.each([1, 2])('each %d', pass);
        circusTest.only.failing('failing', fail);
        (circusTest as Global.ItConcurrent).concurrent.only(
          'concurrent',
          async () => {},
        );
        circusTest('unfocused', pass);
      });
      circusTest('sibling', pass);
    },
    expected: ['each 1', 'each 2', 'failing', 'concurrent'],
    name: 'variants of test.only in describe.skip',
  },
  {
    define: () => {
      circusDescribe.only('only', () => {
        circusTest.skip('skipped', pass);
        circusTest('unmarked', pass);
      });
      circusTest('sibling', pass);
    },
    expected: ['unmarked'],
    name: 'test.skip in describe.only',
  },
  {
    define: () => {
      circusDescribe.skip('skipped', () => {
        circusDescribe.only('only', () => {
          circusTest('unmarked', pass);
        });
        circusTest('in describe.skip', pass);
      });
      circusTest('sibling', pass);
    },
    expected: ['unmarked'],
    name: 'describe.only in describe.skip',
  },
  {
    define: () => {
      getState().testNamePattern = /match/;
      circusDescribe.skip('skipped', () => {
        circusTest.only('match', pass);
        circusTest.only('other', pass);
        circusTest('match unfocused', pass);
      });
    },
    expected: ['match'],
    name: 'test.only in describe.skip with a test name pattern',
  },
])('the innermost modifier wins: $name', async ({define, expected}) => {
  define();

  const {testResults} = await run();

  const finished = testResults.filter(({status}) => status === 'done');
  expect(finished.map(({testPath}) => testPath.at(-1))).toEqual(expected);
  expect(finished.flatMap(({errors}) => errors)).toEqual([]);
});

test('retries a skipped describe for its focused test', async () => {
  let attempts = 0;
  circusDescribe.skip('skipped', () => {
    getState().describeRetryOptions.set(getState().currentDescribeBlock, {
      numRetries: 1,
    });
    circusTest.only('focused', () => {
      attempts++;
      if (attempts === 1) {
        throw new Error('retry');
      }
    });
  });

  const {testResults} = await run();

  expect(attempts).toBe(2);
  expect(testResults[0].errors).toEqual([]);
});
