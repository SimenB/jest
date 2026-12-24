/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {type LoadFnOutput, registerHooks} from 'node:module';
import * as path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileFunction} from 'node:vm';
import {isError} from 'jest-util';
import findCompileError from './findCompileError';

type TransformHookOptions = {
  extensions: ReadonlyArray<string>;
  shouldTransform: (filename: string) => boolean;
  shouldTransformESModule: (filename: string) => boolean;
  transform: (code: string, filename: string) => string;
  transformESModule: (code: string, filename: string) => string;
};

// Node never compiles these as JavaScript, so there is no code to transform.
const NON_JAVASCRIPT_EXTENSIONS = new Set(['.json', '.node', '.wasm']);

function isCommonJS(code: string): boolean {
  try {
    compileFunction(code, [
      'exports',
      'require',
      'module',
      '__filename',
      '__dirname',
    ]);
    return true;
  } catch {
    return false;
  }
}

// Some transformers emit CommonJS even when asked for ESM. They can leave
// `import.meta` and top-level `await` in place, so both have to compile.
function isCommonJSOutput(code: string): boolean {
  const body = code.replaceAll(/\bimport\s*\.\s*meta\b/g, '({})');
  return (
    /\b(?:exports|require\s*\()/.test(code) &&
    isCommonJS(`async () => {${body}\n}`)
  );
}

function describeError(error: unknown): string {
  return isError(error) ? error.message : String(error);
}

/**
 * Until the returned function is called, transforms what `require` loads,
 * CommonJS that `import` loads, and ES modules that Node cannot load by itself.
 * Also lets relative `import`s leave out the file extension.
 */
export default function addTransformHook({
  extensions,
  shouldTransform,
  shouldTransformESModule,
  transform,
  transformESModule,
}: TransformHookOptions): () => void {
  // When Jest itself runs inside a Jest test, `jest-runtime` already transforms
  // what is loaded, and its `registerHooks` throws.
  if ('jest-symbol-do-not-touch' in globalThis) {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    return () => {};
  }

  const hookedExtensions = new Set(
    extensions.filter(extension => !NON_JAVASCRIPT_EXTENSIONS.has(extension)),
  );

  const hooks = registerHooks({
    load(url, context, nextLoad) {
      if (!url.startsWith('file:')) {
        return nextLoad(url, context);
      }

      const filename = fileURLToPath(url);
      const extension = path.extname(filename);
      const isRequire = context.conditions.includes('require');
      const canTransformAsESModule =
        !isRequire &&
        hookedExtensions.has(extension) &&
        shouldTransformESModule(filename);

      let loaded: LoadFnOutput;
      let loadError: Error | undefined;
      try {
        loaded = nextLoad(url, context);
      } catch (error) {
        if (!canTransformAsESModule || !isError(error)) {
          throw error;
        }
        // Without a format, Node rejects extensions it does not know, such as
        // `.tsx`, and TypeScript it cannot strip, such as enums.
        loadError = error;
        loaded = nextLoad(url, {...context, format: 'module'});
      }

      if (loaded.source == null) {
        return loaded;
      }

      const source =
        typeof loaded.source === 'string'
          ? loaded.source
          : new TextDecoder().decode(loaded.source);

      if (!isRequire && loaded.format?.startsWith('commonjs') !== true) {
        if (
          !canTransformAsESModule ||
          loaded.format?.startsWith('module') !== true
        ) {
          return loaded;
        }

        const nodeError =
          loadError ?? findCompileError(url, source, loaded.format);
        if (nodeError === undefined) {
          return loaded;
        }

        let code: string;
        try {
          code = transformESModule(source, filename);
        } catch (error) {
          throw new Error(
            `jest: failed to transform ${filename}, which Node.js cannot load by itself\n\n` +
              `Node.js: ${nodeError.message}\n\n` +
              `Transformer: ${describeError(error)}`,
            {cause: error},
          );
        }

        if (isCommonJSOutput(code)) {
          if (loadError !== undefined) {
            throw loadError;
          }
          return loaded;
        }

        return {...loaded, format: 'module', source: code};
      }

      if (
        extension === '.mjs' ||
        !hookedExtensions.has(extension) ||
        !shouldTransform(filename)
      ) {
        return loaded;
      }

      const code = transform(source, filename);

      return {
        ...loaded,
        // Node derived the format from the original file and its `package.json`,
        // but e.g. Babel emits CommonJS for a file in a `type: module` package.
        format: isCommonJS(code) ? 'commonjs' : 'module',
        source: code,
      };
    },
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if (
          /^\.\.?\//.test(specifier) &&
          isError(error) &&
          'code' in error &&
          (error.code === 'ERR_MODULE_NOT_FOUND' ||
            error.code === 'ERR_UNSUPPORTED_DIR_IMPORT')
        ) {
          for (const extension of extensions) {
            try {
              return nextResolve(`${specifier}${extension}`, context);
            } catch {}
          }
        }

        throw error;
      }
    },
  });

  return () => hooks.deregister();
}
