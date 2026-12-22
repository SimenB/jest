/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type {Debugger, InspectorNotification, Session} from 'node:inspector';
import * as path from 'node:path';
import {fileURLToPath} from 'node:url';
import {CoverageInstrumenter, type V8Coverage} from 'collect-v8-coverage';
import type {V8CoverageResult} from '@jest/test-result';
import {
  type ShouldInstrumentOptions,
  type TransformResult,
  shouldInstrument,
} from '@jest/transform';
import type {Config} from '@jest/types';
import type {TransformCache} from './TransformCache';

// `collect-v8-coverage` leaves its session out of its types.
type InstrumenterWithSession = CoverageInstrumenter & {
  readonly session: Session;
};

function isInsideDirectory(directory: string, filename: string): boolean {
  const relativePath = path.relative(directory, filename);
  return (
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

export class V8CoverageCollector {
  private readonly coverageOptions: ShouldInstrumentOptions;
  private readonly config: Config.ProjectConfig;
  private readonly transformCache: TransformCache;
  private instrumenter: CoverageInstrumenter | undefined;
  private readonly outerScriptIds = new Set<string>();
  private result: V8Coverage | undefined;
  private sources: Map<string, TransformResult> | undefined;

  constructor(
    coverageOptions: ShouldInstrumentOptions,
    config: Config.ProjectConfig,
    transformCache: TransformCache,
  ) {
    this.coverageOptions = coverageOptions;
    this.config = config;
    this.transformCache = transformCache;
  }

  async start(): Promise<void> {
    this.instrumenter = new CoverageInstrumenter();
    this.sources = new Map();
    this.outerScriptIds.clear();

    const {session} = this.instrumenter as InstrumenterWithSession;
    const recordOuterScript = ({
      params,
    }: InspectorNotification<Debugger.ScriptParsedEventDataType>) => {
      const contextData = params.executionContextAuxData as
        {isDefault?: boolean} | undefined;
      if (contextData?.isDefault) {
        this.outerScriptIds.add(params.scriptId);
      }
    };

    // Enabling the debugger announces every script that is already loaded. The
    // ones in the default context belong to Jest, e.g. a custom environment.
    session.on('Debugger.scriptParsed', recordOuterScript);
    await this.instrumenter.startInstrumenting();
    session.off('Debugger.scriptParsed', recordOuterScript);
  }

  async stop(): Promise<void> {
    if (!this.instrumenter || !this.sources) {
      throw new Error('You need to call `collectV8Coverage` first.');
    }
    this.result = await this.instrumenter.stopInstrumenting();
    this.sources = new Map([
      ...this.sources,
      ...this.transformCache.getEntries(),
    ]);
  }

  // Snapshot transforms about to be cleared (e.g. by `resetModules`) so the
  // mapping from URL to transformed source survives across the reset.
  snapshotTransforms(): void {
    if (
      !this.coverageOptions.collectCoverage ||
      this.coverageOptions.coverageProvider !== 'v8' ||
      !this.sources
    ) {
      return;
    }
    this.sources = new Map([
      ...this.sources,
      ...this.transformCache.getEntries(),
    ]);
  }

  getResult(): V8CoverageResult {
    if (!this.result || !this.sources) {
      throw new Error('You need to call `stopCollectingV8Coverage` first.');
    }
    const sources = this.sources;
    const loadedFilenames = [...sources.keys()];
    return this.result
      .filter(
        res =>
          res.url.startsWith('file://') &&
          !this.outerScriptIds.has(res.scriptId),
      )
      .map(res => ({...res, url: fileURLToPath(res.url)}))
      .filter(
        res =>
          isInsideDirectory(
            this.coverageOptions.globalRootDir ?? this.config.rootDir,
            res.url,
          ) &&
          shouldInstrument(
            res.url,
            this.coverageOptions,
            this.config,
            loadedFilenames,
          ),
      )
      .map(result => ({
        codeTransformResult: sources.get(result.url),
        result,
      }));
  }

  reset(): void {
    this.sources?.clear();
    this.result = undefined;
    this.instrumenter = undefined;
  }
}
