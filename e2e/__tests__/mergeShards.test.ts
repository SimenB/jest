/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {tmpdir} from 'node:os';
import * as path from 'node:path';
import * as fs from 'graceful-fs';
import {isJestJasmineRun} from '@jest/test-utils';
import {tryRealpath} from 'jest-util';
import {cleanup, copyDir, run as runCommand, writeFiles} from '../Utils';
import runJest from '../runJest';

const FIXTURE = path.resolve(__dirname, '../merge-shards');
const DIR = path.join(tryRealpath(tmpdir()), 'merge-shards-test');
const NOT_COMPARED = new Set([
  'duration',
  'endTime',
  'hash',
  'startAt',
  'startTime',
  'startedAt',
]);
const DELETED_TEST_SNAPSHOT =
  'packages/plain/__snapshots__/failsDeleted.test.js.snap';
const ONLY_PASSING = '--testPathIgnorePatterns=fails';

beforeEach(() => {
  cleanup(DIR);
  fs.mkdirSync(DIR);
});

afterAll(() => cleanup(DIR));

const createProject = (name = 'project') => {
  const project = path.join(DIR, name);
  fs.mkdirSync(path.dirname(project), {recursive: true});
  copyDir(FIXTURE, project);
  // In the fixture it would be an obsolete snapshot of this repository
  fs.writeFileSync(
    path.join(project, DELETED_TEST_SNAPSHOT),
    '// Jest Snapshot v1, https://jestjs.io/docs/snapshot-testing\n',
  );
  return project;
};

const run = (project: string, args: Array<string>) =>
  runJest(project, ['--ci', ...args], {
    // The copied project has no `node_modules`
    nodePath: path.resolve(__dirname, '../../node_modules'),
    stripAnsi: true,
  });

const saveShard = (project: string, shard: string, args: Array<string> = []) =>
  run(project, [...args, `--shard=${shard}`, '--saveShard']);

const merge = (project: string, args: Array<string> = []) =>
  run(project, ['--mergeShards', ...args]);

const shardFile = (project: string, name: string) =>
  path.join(project, 'jest-shards', `shard-${name}.jsonl.gz`);

const readJson = (...filePath: Array<string>) =>
  JSON.parse(fs.readFileSync(path.join(...filePath), 'utf8'));

// The same rules as in the reporter of the fixture
const withComparableFrames = (text: string) =>
  text
    .split('\n')
    .filter(line => !/^\s*at .*(?:jest-runner|node:internal)/.test(line))
    .map(line => line.replace(/^(\s*at )async /, '$1'))
    .join('\n');

const readOutput = (project: string) => {
  const {testResults, ...output} = JSON.parse(
    fs.readFileSync(path.join(project, 'output.json'), 'utf8'),
    (key, value) => {
      if (NOT_COMPARED.has(key)) {
        return undefined;
      }
      return typeof value === 'string' ? withComparableFrames(value) : value;
    },
  );

  return {
    ...output,
    testResults: testResults.sort((a: {name: string}, b: {name: string}) =>
      a.name.localeCompare(b.name),
    ),
  };
};

const readAll = (project: string) => ({
  output: readOutput(project),
  recorded: readJson(project, 'recorded.json'),
});

const WRITE_OUTPUT = ['--json', '--outputFile=output.json'];

test.each([
  {name: 'in band', shardArgs: ['--runInBand']},
  {name: 'in workers', shardArgs: ['--maxWorkers=2', '--no-cache']},
])(
  'three merged shards report the same as a full run, $name',
  ({shardArgs}) => {
    const project = createProject();
    const fullRun = run(project, ['--runInBand', ...WRITE_OUTPUT]);
    const expected = readAll(project);
    cleanup(path.join(project, 'output.json'));

    for (const shard of ['1/3', '2/3', '3/3']) {
      saveShard(project, shard, shardArgs);
    }
    cleanup(path.join(project, 'recorded.json'));
    const {exitCode, stderr} = merge(project, WRITE_OUTPUT);

    expect(stderr).toContain('Merged test results from 3 shards\n');
    expect(exitCode).toBe(fullRun.exitCode);
    expect(readAll(project)).toEqual(expected);

    expect(Object.keys(expected.recorded.calls)).toHaveLength(9);
    expect(expected.recorded.complete).toContain('filesRemoved: 1');

    const getSummary = (output: string) =>
      /Test Suites:.*\nTests:.*\nSnapshots:.*/.exec(output)?.[0];
    expect(getSummary(stderr)).toBeDefined();
    expect(getSummary(stderr)).toBe(getSummary(fullRun.stderr));
  },
);

test('does not support coverage', () => {
  const project = createProject();

  for (const {exitCode, stderr} of [
    saveShard(project, '1/2', ['--coverage']),
    merge(project, ['--coverage']),
  ]) {
    expect(stderr).toContain('does not support coverage yet');
    expect(exitCode).toBe(1);
  }
});

test('--saveShard=results saves the results of a run with coverage', () => {
  const project = createProject();
  const shard = run(project, [
    '--coverage',
    '--shard=1/1',
    '--saveShard=results',
    ONLY_PASSING,
  ]);
  expect(shard.stdout).toContain('math.js');

  const {exitCode, stdout} = merge(project);

  expect(stdout).toBe('Merged test results from 1 shard');
  expect(exitCode).toBe(0);
});

test('merges the projects that --selectProjects chose', () => {
  const project = createProject();
  const args = ['--selectProjects=plain', ONLY_PASSING];
  saveShard(project, '1/2', args);
  saveShard(project, '2/2', args);

  const {exitCode, stderr} = merge(project, ['--selectProjects=plain']);

  expect(stderr).toMatch(/Test Suites: 3 passed, 3 total/);
  expect(exitCode).toBe(0);
});

test('shows the seeds of the shards', () => {
  const project = createProject();
  saveShard(project, '1/2', [ONLY_PASSING, '--seed=1', '--showSeed']);
  saveShard(project, '2/2', [ONLY_PASSING, '--seed=2', '--showSeed']);

  const {stderr} = merge(project);

  expect(stderr).toMatch(/Seed: +1 \(shard 1\/2\), 2 \(shard 2\/2\)\n/);
});

test('shows the snapshot files that the shards removed, and removes none itself', () => {
  const project = createProject();
  const snapshotFile = path.join(project, DELETED_TEST_SNAPSHOT);
  saveShard(project, '1/2', ['--updateSnapshot']);
  saveShard(project, '2/2', ['--updateSnapshot']);
  expect(fs.existsSync(snapshotFile)).toBe(false);
  fs.writeFileSync(snapshotFile, '');

  const {stderr} = merge(project);

  expect(stderr).toMatch(/Snapshots: .*1 file removed/);
  expect(fs.existsSync(snapshotFile)).toBe(true);
});

describe('shards that cannot be merged', () => {
  const expectError = (project: string, message: string) => {
    const {exitCode, stderr} = merge(project);
    expect(stderr).toContain('Cannot merge shards:');
    expect(stderr).toContain(message);
    expect(exitCode).toBe(1);
  };

  const saveBoth = () => {
    const project = createProject();
    saveShard(project, '1/2', [ONLY_PASSING]);
    saveShard(project, '2/2', [ONLY_PASSING]);
    return project;
  };

  test('shards of other projects', () => {
    const project = saveBoth();
    const {stderr} = merge(project, ['--selectProjects=plain']);
    expect(stderr).toContain('differ from the projects of this run');
  });

  test('shards from another directory', () => {
    const checkout = createProject('other/checkout');
    saveShard(checkout, '1/1', [ONLY_PASSING]);
    const project = createProject();
    fs.mkdirSync(path.join(project, 'jest-shards'));
    fs.copyFileSync(shardFile(checkout, '1-1'), shardFile(project, '1-1'));

    expectError(project, `was saved in ${checkout}, but this run is in`);
  });

  test('a shard that crashed after an earlier run', () => {
    const project = saveBoth();
    const crash = path.join(project, 'crash.js');
    fs.writeFileSync(
      crash,
      "module.exports = () => { throw new Error('crash'); };",
    );

    const {exitCode} = saveShard(project, '1/2', [
      ONLY_PASSING,
      `--globalTeardown=${crash}`,
    ]);

    expect(exitCode).toBe(1);
    expect(fs.readdirSync(path.join(project, 'jest-shards'))).toEqual([
      'shard-2-2.jsonl.gz',
    ]);
    expectError(project, 'Missing shard 1/2 in');
  });
});

test('--bail saves an incomplete shard', () => {
  const project = createProject();
  saveShard(project, '1/1', ['--bail', '--runInBand', 'packages/plain']);

  const {exitCode, stderr, stdout} = merge(project, ['--bail']);

  expect(stderr).toMatch(/Test Suites: 1 failed, .*\d of 6 total/);
  expect(stdout).toContain(
    'Shard 1/1 is incomplete, because `bail` stopped it.',
  );
  expect(exitCode).toBe(1);
});

describe('in a small project', () => {
  const FAILING = `
    test('fails', () => {
      console.log('x'.repeat(200_000));
      expect(1).toBe(2);
    });
  `;

  const createSmallProject = (
    files: Record<string, string>,
    config: Record<string, unknown> = {},
  ) => {
    const project = path.join(DIR, 'small');
    writeFiles(project, {
      'package.json': JSON.stringify({
        jest: {testEnvironment: 'node', ...config},
      }),
      ...files,
    });
    return project;
  };

  test('shards with another selection of tests cannot be merged', () => {
    const project = createSmallProject(
      Object.fromEntries(
        ['a', 'b', 'c', 'd'].map(name => [
          `${name}.test.js`,
          `test('${name}', () => {});`,
        ]),
      ),
    );
    saveShard(project, '1/2');
    saveShard(project, '2/2', ['a.test', '--passWithNoTests']);

    const {exitCode, stderr} = merge(project);

    expect(stderr).toContain('were split from different lists of tests');
    expect(exitCode).toBe(1);
  });

  test('fails if a custom sequencer leaves out a test', () => {
    const project = createSmallProject(
      {
        'a.test.js': "test('a', () => {});",
        'b.test.js': "test('b', () => {});",
        'c.test.js': "test('c', () => {});",
        'sequencer.js': `
          const {default: Sequencer} = require(${JSON.stringify(
            require.resolve('@jest/test-sequencer'),
          )});
          module.exports = class extends Sequencer {
            shard(tests, {shardIndex}) {
              const name = ['a.test.js', 'b.test.js'][shardIndex - 1];
              return tests.filter(test => test.path.endsWith(name));
            }
          };
        `,
      },
      {testSequencer: './sequencer.js'},
    );
    saveShard(project, '1/2');
    saveShard(project, '2/2');

    const {exitCode, stderr} = merge(project);

    expect(stderr).toContain('Some tests are in none of the shards');
    expect(exitCode).toBe(1);
  });

  test('a custom sequencer can change the list of tests', () => {
    const project = createSmallProject(
      {
        'a.test.js': "test('a', () => {});",
        'b.test.js': "test('b', () => {});",
        'sequencer.js': `
          const {default: Sequencer} = require(${JSON.stringify(
            require.resolve('@jest/test-sequencer'),
          )});
          module.exports = class extends Sequencer {
            shard(tests, {shardIndex}) {
              tests.sort((a, b) => (a.path < b.path ? -1 : 1));
              return tests.splice(shardIndex - 1, 1);
            }
          };
        `,
      },
      {testSequencer: './sequencer.js'},
    );
    saveShard(project, '1/2');
    saveShard(project, '2/2');

    const {exitCode, stderr} = merge(project);

    expect(stderr).toContain('Tests:       2 passed, 2 total');
    expect(exitCode).toBe(0);
  });

  test('opens the file before `globalSetup`, so that it can fail early', () => {
    const project = createSmallProject(
      {
        'a.test.js': "test('a', () => {});",
        'setup.js':
          "module.exports = () => console.log('directory exists: ' + require('fs').existsSync('jest-shards'));",
      },
      {globalSetup: '<rootDir>/setup.js'},
    );

    const {exitCode, stdout} = saveShard(project, '1/1');

    expect(stdout).toContain('directory exists: true');
    expect(exitCode).toBe(0);
  });

  test('shows the selection of tests in the summary', () => {
    const project = createSmallProject({
      'a.test.js': "test('fast', () => {}); test('slow', () => {});",
      'b.test.js': "test('fast', () => {});",
      'c.test.js': "test('fast', () => {});",
    });
    const args = ['[ab].test', '-t=fast'];
    const getSelection = ({stderr}: {stderr: string}) =>
      /^Ran all test suites.*$/m.exec(stderr)?.[0];
    const expected = getSelection(run(project, args));

    saveShard(project, '1/2', args);
    saveShard(project, '2/2', args);

    expect(expected).toContain('matching [ab].test with tests matching "fast"');
    expect(getSelection(merge(project))).toBe(expected);
  });

  test('--bail saves the shard when several workers fail at once', () => {
    const project = createSmallProject(
      Object.fromEntries(
        Array.from({length: 8}, (_, index) => [
          `test${index}.test.js`,
          FAILING,
        ]),
      ),
    );

    for (let attempt = 0; attempt < 3; attempt++) {
      cleanup(path.join(project, 'jest-shards'));
      saveShard(project, '1/1', ['--bail', '--maxWorkers=4', '--no-cache']);
      expect(fs.existsSync(shardFile(project, '1-1'))).toBe(true);
    }
    expect(merge(project).stderr).toMatch(/Test Suites: .*failed.* of 8 total/);
  });

  test.each([
    {args: ['--verbose'], files: ['a', 'b']},
    {args: [], files: ['a']},
  ])('prints console output with $args and files $files', ({args, files}) => {
    const project = createSmallProject(
      Object.fromEntries(
        files.map(name => [
          `${name}.test.js`,
          `test('logs', () => console.log('from ${name}'));`,
        ]),
      ),
    );
    const shard = saveShard(project, '1/1');
    // Only a single test file lists its tests, with and without `--saveShard`
    expect(shard.stderr.includes('✓ logs')).toBe(files.length === 1);

    const {exitCode, stderr} = merge(project, args);

    for (const name of files) {
      expect(stderr).toContain(`from ${name}`);
    }
    expect(stderr).toContain('✓ logs');
    expect(exitCode).toBe(0);
  });

  test('--json and testResultsProcessor get the open handles of the shards', () => {
    const project = createSmallProject(
      {
        'a.test.js':
          "test('a', () => { require('http').createServer().listen(0); });",
        'processor.js':
          "module.exports = results => { console.log('handles: ' + results.openHandles.length); return results; };",
      },
      {testResultsProcessor: '<rootDir>/processor.js'},
    );
    saveShard(project, '1/1', ['--detectOpenHandles', '--forceExit']);

    const {stderr, stdout} = merge(project, WRITE_OUTPUT);

    expect(stdout).toContain('handles: 1');
    expect(readJson(project, 'output.json').openHandles).toEqual([
      expect.objectContaining({message: 'TCPSERVERWRAP'}),
    ]);
    expect(stderr).toContain('1 open handle');
  });

  test('a merge runs neither `git` nor the setup of a filter', () => {
    const project = createSmallProject({
      'a.test.js': "test('a', () => {});",
      'filter.js':
        "module.exports = paths => ({filtered: paths.map(test => ({test}))}); module.exports.setup = () => console.log('filter setup');",
    });
    runCommand('git init', project);
    saveShard(project, '1/1');

    const {exitCode, stdout} = merge(project, [
      '--changedSince=no-such-branch',
      '--filter=<rootDir>/filter.js',
    ]);

    expect(stdout).not.toContain('filter setup');
    expect(exitCode).toBe(0);
  });

  test('--bail fails once if the shard cannot be saved', () => {
    // Without cached durations from other tests, the larger file runs first
    const project = createSmallProject({
      'teardown.js': "module.exports = () => console.log('teardown');",
      'unsaved.test.js': `
        test('fails', () => {
          const file = 'jest-shards/shard-1-1.jsonl.gz/file';
          require('fs').mkdirSync(require('path').join(__dirname, file), {recursive: true});
          throw new Error('failed');
        });
      `,
      'x.test.js': "test('x', () => {});",
    });

    const {exitCode, stderr, stdout} = saveShard(project, '1/1', [
      '--bail',
      '--runInBand',
      '--globalTeardown=<rootDir>/teardown.js',
      '--testFailureExitCode=0',
    ]);

    expect(stderr).toContain('Could not save the run to');
    expect(stderr).not.toContain('x.test.js');
    expect(stdout.match(/teardown/g)).toHaveLength(1);
    expect(exitCode).toBe(1);
  });

  // `jest.retryTimes` only works with `jest-circus`
  const testOnCircus = isJestJasmineRun() ? test.skip : test;

  testOnCircus('keeps the retries of a test', () => {
    const project = createSmallProject({
      'a.test.js': `
        let attempts = 0;
        jest.retryTimes(1, {logErrorsBeforeRetry: true});
        test('passes the second time', () => expect(++attempts).toBe(2));
      `,
    });
    run(project, WRITE_OUTPUT);
    const expected = readOutput(project);

    saveShard(project, '1/1');
    const {exitCode, stderr} = merge(project, WRITE_OUTPUT);

    expect(exitCode).toBe(0);
    expect(stderr).toContain('Flaky tests that passed on a retry');
    expect(readOutput(project)).toEqual(expected);
    expect(expected.testResults[0].assertionResults[0]).toMatchObject({
      invocations: 2,
      retryReasons: [expect.stringContaining('Expected: 2')],
    });
  });

  test('fails if a custom reporter returns an error', () => {
    const project = createSmallProject(
      {
        'a.test.js': "test('a', () => {});",
        'reporter.js':
          "module.exports = class { getLastError() { return new Error('from the reporter'); } };",
      },
      {reporters: ['default', '<rootDir>/reporter.js']},
    );
    saveShard(project, '1/1');

    const {exitCode, stderr} = merge(project);

    expect(stderr).toContain('Tests:       1 passed, 1 total');
    expect(exitCode).toBe(1);
  });

  test('reads and writes --shardDirectory', () => {
    const project = createSmallProject({
      'a.test.js': "test('a', () => {});",
    });
    saveShard(project, '1/1', ['--shardDirectory=saved']);

    expect(fs.existsSync(path.join(project, 'saved/shard-1-1.jsonl.gz'))).toBe(
      true,
    );
    expect(merge(project, ['--shardDirectory=saved']).exitCode).toBe(0);
  });

  test('replays a runner that only reports whole files next to the default runner', () => {
    const project = createSmallProject(
      {
        'empty.lint.js': '',
        'fails.lint.js': '',
        'leaks.lint.js': '',
        'passes.lint.js': '',
        'passes.test.js': "test('passes', () => {});",
        'runner.js': `
          const path = require('node:path');

          // Sets the length of the stacks that are compared. The default runner
          // sets it too, but not every shard uses it.
          Error.stackTraceLimit = 100;

          const createResult = (testPath, status) => ({
            failureMessage: status === 'failed' ? 'not clean' : null,
            leaks: path.basename(testPath).startsWith('leaks'),
            numFailingTests: status === 'failed' ? 1 : 0,
            numPassingTests: status === 'passed' ? 1 : 0,
            numPendingTests: 0,
            numTodoTests: 0,
            openHandles: [],
            perfStats: {end: 2, runtime: 1, slow: false, start: 1},
            skipped: false,
            snapshot: {
              added: 0,
              fileDeleted: false,
              matched: 0,
              unchecked: 0,
              uncheckedKeys: [],
              unmatched: 0,
              updated: 0,
            },
            testFilePath: testPath,
            testResults: path.basename(testPath).startsWith('empty') ? [] : [{
              ancestorTitles: [],
              duration: 1,
              failureMessages: status === 'failed' ? ['not clean'] : [],
              fullName: 'is clean',
              numPassingAsserts: 0,
              status,
              title: 'is clean',
            }],
          });

          module.exports = class FileRunner {
            async runTests(tests, watcher, onStart, onResult, onFailure) {
              for (const test of tests) {
                await onStart(test);
                const name = path.basename(test.path);
                if (name.startsWith('throws')) {
                  await onFailure(test, {message: 'broken', stack: 'Error: broken'});
                } else {
                  const status = name.startsWith('fails') ? 'failed' : 'passed';
                  await onResult(test, createResult(test.path, status));
                }
              }
            }
          };
        `,
        'throws.lint.js': '',
      },
      {
        projects: [
          {
            displayName: 'lint',
            runner: '<rootDir>/runner.js',
            testMatch: ['**/*.lint.js'],
            transform: {},
          },
          {
            displayName: 'test',
            testEnvironment: 'node',
            testMatch: ['**/*.test.js'],
            transform: {},
          },
        ],
        reporters: [path.join(FIXTURE, 'reporter.js')],
      },
    );
    run(project, ['--runInBand']);
    const expected = readJson(project, 'recorded.json');
    cleanup(path.join(project, 'recorded.json'));

    saveShard(project, '1/2');
    saveShard(project, '2/2');
    merge(project);

    expect(readJson(project, 'recorded.json')).toEqual(expected);
    expect(Object.keys(expected.calls)).toHaveLength(6);
  });

  test('transforms custom reporters', () => {
    const project = createSmallProject(
      {
        'a.test.js': "test('a', () => {});",
        'reporter.js': `
          module.exports = class Reporter {
            onRunComplete() {
              console.log('The reporter is original');
            }
          };
        `,
        'transformer.js': `
          module.exports = {
            process: code => ({code: code.replace('original', 'transformed')}),
          };
        `,
      },
      {
        reporters: ['<rootDir>/reporter.js'],
        transform: {'reporter\\.js$': '<rootDir>/transformer.js'},
      },
    );
    saveShard(project, '1/1');

    expect(merge(project).stdout).toContain('The reporter is transformed');
  });

  test('uses the exit code of the merge, and prints JSON to stdout', () => {
    const project = createSmallProject({'a.test.js': FAILING});
    saveShard(project, '1/1');

    const {exitCode, stdout} = merge(project, [
      '--json',
      '--testFailureExitCode=7',
    ]);

    expect(exitCode).toBe(7);
    expect(JSON.parse(stdout).numFailedTests).toBe(1);
  });
});

test('a shard without tests is saved only with --passWithNoTests', () => {
  const project = createProject();
  const args = ['positive', ONLY_PASSING];
  saveShard(project, '1/2', args);

  const withoutTests = saveShard(project, '2/2', args);
  expect(withoutTests.stdout + withoutTests.stderr).toContain('No tests found');
  expect(withoutTests.exitCode).toBe(1);
  expect(fs.existsSync(shardFile(project, '2-2'))).toBe(false);

  const passing = saveShard(project, '2/2', [...args, '--passWithNoTests']);
  expect(passing.exitCode).toBe(0);
  const {exitCode, stderr} = merge(project, [ONLY_PASSING]);
  expect(stderr).toContain('Tests:       2 passed, 2 total');
  expect(exitCode).toBe(0);
});
