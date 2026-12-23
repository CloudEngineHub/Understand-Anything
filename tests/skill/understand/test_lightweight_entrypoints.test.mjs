import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSyncWithTimeout } from '../../helpers/process.mjs';

const plugin = resolve('understand-anything-plugin');

describe('analysis entry point dependencies', () => {
  it('imports callable pipeline APIs from eval with a positional project argument', () => {
    const entries = [
      ['prepare-incremental.mjs', 'prepareIncremental'],
      ['finalize-incremental.mjs', 'finalizeIncremental'],
      ['compute-batches.mjs', 'computeBatches'],
      ['prepare-structure.mjs', 'prepareStructure'],
      ['materialize-batch.mjs', 'materializeBatch'],
      ['complete-batch.mjs', 'completeBatch'],
      ['finalize-full.mjs', 'finalizeFull'],
      ['validate-full-analysis.mjs', 'validateFullAnalysisRun'],
    ].map(([module, name]) => [pathToFileURL(resolve(plugin, 'skills/understand', module)).href, name]);
    const source = `const entries = ${JSON.stringify(entries)};
      const results = [];
      for (const [url, name] of entries) results.push(typeof (await import(url))[name]);
      console.log(JSON.stringify(results));`;
    const result = execFileSyncWithTimeout(process.execPath, ['--input-type=module', '-e', source, 'project-does-not-exist'], { encoding: 'utf8' });
    expect(JSON.parse(result)).toEqual(entries.map(() => 'function'));
  });

  it.each([
    'skills/understand/scan-project.mjs',
    'skills/understand/full-analysis-contract.mjs',
    'skills/understand/analysis-resume.mjs',
    'skills/understand/finalize-incremental.mjs',
    'skills/understand/compute-batches.mjs',
  ])('loads %s without evaluating parser implementations', module => {
    const source = `import { createRequire } from 'node:module';
      await import(${JSON.stringify(pathToFileURL(resolve(plugin, module)).href)});
      const require = createRequire(import.meta.url);
      console.log(JSON.stringify(Object.keys(require.cache)));`;
    const loaded = JSON.parse(execFileSyncWithTimeout(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8' }));
    expect(loaded.filter(path => /[\\/](typescript|compiler-sfc|graphql|web-tree-sitter)[\\/]/.test(path))).toEqual([]);
  });

  it.each([
    ['main.ts', 'typescript', 'export function calculate() { return 7; }'],
    ['main.py', 'python', 'def calculate():\n    return 7\n'],
    ['main.rb', 'ruby', 'def calculate\n  7\nend\n'],
  ])('computes revisions and loads only the needed parser for %s', (path, language, content) => {
    const source = `import { createRequire } from 'node:module';
      import { mkdtempSync, rmSync } from 'node:fs';
      import { tmpdir } from 'node:os';
      import { join } from 'node:path';
      import { AnalysisRuntime } from ${JSON.stringify(pathToFileURL(resolve(plugin, 'scripts/lib/analysis-runtime.mjs')).href)};
      const require = createRequire(import.meta.url);
      const directory = mkdtempSync(join(tmpdir(), 'ua-lazy-runtime-'));
      try {
        const runtime = new AnalysisRuntime(directory);
        const file = ${JSON.stringify({ path, language, fileCategory: 'code' })};
        const revision = runtime.revision(file);
        const before = Object.keys(require.cache);
        const result = await runtime.analyze(file, ${JSON.stringify(content)});
        console.log(JSON.stringify({ revision, before, after: Object.keys(require.cache), result }));
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }`;
    const result = JSON.parse(execFileSyncWithTimeout(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8' }));
    expect(result.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(result.before.filter(path => /[\\/](typescript|compiler-sfc|graphql|web-tree-sitter)[\\/]/.test(path))).toEqual([]);
    expect(result.result.structureOutcome).toBe('succeeded');
    expect(result.result.analysis.functions[0].name).toBe('calculate');
    expect(result.after.filter(path => /[\\/](compiler-sfc|graphql)[\\/]/.test(path))).toEqual([]);
    if (language !== 'typescript') expect(result.after.filter(path => /[\\/]typescript[\\/]/.test(path))).toEqual([]);
  });
});
