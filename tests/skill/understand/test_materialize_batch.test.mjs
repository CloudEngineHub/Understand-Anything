import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { extractStructure } from '../../../understand-anything-plugin/skills/understand/extract-structure.mjs';
import { completeBatch } from '../../../understand-anything-plugin/skills/understand/complete-batch.mjs';
import { materializeBatch } from '../../../understand-anything-plugin/skills/understand/materialize-batch.mjs';
import { readBatchOutput, validateFullAnalysis } from '../../../understand-anything-plugin/skills/understand/full-analysis-contract.mjs';

const skill = resolve('understand-anything-plugin/skills/understand');
const roots = [];
const save = (path, value) => writeFileSync(path, JSON.stringify(value));
const run = (script, ...args) => spawnSync(process.execPath, [join(skill, script), ...args], { encoding: 'utf8' });
const annotation = (id, summary) => ({ id, summary, tags: [], complexity: 'simple' });

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function fixture() {
  const base = resolve('.private/materialize-batch-tests');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'project-'));
  roots.push(root);
  const inter = join(root, '.ua', 'intermediate');
  mkdirSync(inter, { recursive: true });
  writeFileSync(join(root, 'values.ts'), Array.from({ length: 120 }, (_, index) =>
    `export function value${index}() { return ${index}; }\n`).join(''));
  writeFileSync(join(root, 'neighbor.ts'), 'export const marker = true;\n');
  const files = ['values.ts', 'neighbor.ts'].map(path => ({ path, language: 'typescript', fileCategory: 'code' }));
  const batch = { batchIndex: 1, files: [files[0]] };
  save(join(inter, 'scan-result.json'), { files, totalFiles: files.length, failures: [], importMap: { 'values.ts': [], 'neighbor.ts': [] } });
  save(join(inter, 'batches.json'), { totalBatches: 2, batches: [batch, { batchIndex: 10, files: [files[1]] }] });
  const identity = { runId: 'materialization-retry', manifestDigest: createHash('sha256').update(readFileSync(join(inter, 'batches.json'))).digest('hex') };
  save(join(inter, 'analysis-run.json'), identity);
  const extraction = await extractStructure({ projectRoot: root, batchFiles: batch.files });
  expect(extraction.results[0].functions).toHaveLength(120);
  const structurePath = join(inter, 'structure-1.json');
  save(structurePath, { ...extraction, ...identity, batchIndex: 1 });
  save(join(inter, 'batch-10.json'), { nodes: [{ ...annotation('file:neighbor.ts', 'Exports a marker'), type: 'file', name: 'neighbor.ts', filePath: 'neighbor.ts' }], edges: [] });
  completeBatch(root, 10, 1);
  return { root, inter, batch, structurePath, outputPath: join(inter, 'batch-1.json'), receiptPath: join(inter, 'batch-1.complete.json') };
}

function annotations(nodeCount) {
  if (nodeCount === 0) return { nodes: [], edges: [], failures: [{ stage: 'file-analysis', filePath: 'values.ts', message: 'Semantic analysis cancelled' }] };
  return { nodes: [annotation('file:values.ts', 'Exports numbered getter functions'),
    ...Array.from({ length: nodeCount - 1 }, (_, index) => annotation(`function:values.ts:value${index}`, `Returns ${index}`))], edges: [] };
}

function materialize(f, document, cli = false) {
  const path = join(f.inter, 'semantic-1.json');
  save(path, document);
  if (cli) return run('materialize-batch.mjs', f.root, f.structurePath, path, f.outputPath);
  return materializeBatch(f.root, f.structurePath, path, f.outputPath);
}

function materializeSuccessfully(f, nodeCount) {
  return materialize(f, annotations(nodeCount));
}

function complete(f, result) {
  const failurePath = join(f.inter, 'failures-1.json');
  save(failurePath, result.failures);
  completeBatch(f.root, 1, result.partCount, failurePath);
  const { analysis } = validateFullAnalysis(f.root);
  expect(analysis.status).toBe(result.failures.length ? 'partial' : 'complete');
}

function snapshot(f) {
  return Object.fromEntries(readdirSync(f.inter).filter(name => /^batch-.*\.json$/.test(name))
    .map(name => [name, readFileSync(join(f.inter, name), 'utf8')]));
}

describe('batch output replacement', () => {
  it('materializes and records persisted batch output through both CLI entry points', async () => {
    const f = await fixture();
    const materialized = materialize(f, annotations(61), true);
    expect(materialized.status, materialized.stderr).toBe(0);
    const result = JSON.parse(materialized.stdout);
    expect(result.partCount).toBe(2);
    const completed = run('complete-batch.mjs', f.root, '1', String(result.partCount));
    expect(completed.status, completed.stderr).toBe(0);
    expect(completed.stdout).toBe('Recorded batch 1: 2 part(s), 0 failure(s)\n');
    expect(validateFullAnalysis(f.root).analysis.status).toBe('complete');
    expect(JSON.parse(readFileSync(f.receiptPath, 'utf8')).parts.map(part => part.name))
      .toEqual(result.parts.map(path => basename(path)));
    const before = snapshot(f);
    const invalid = run('complete-batch.mjs', f.root, '1', '1');
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain('part');
    expect(snapshot(f)).toEqual(before);
  });

  it.each([[61, 60], [60, 61], [121, 61], [61, 121], [61, 61], [60, 0], [61, 0], [0, 61]])(
    'replaces %i-node output with %i-node output and completes the current batch', async (beforeCount, afterCount) => {
      const f = await fixture();
      const previous = materializeSuccessfully(f, beforeCount);
      complete(f, previous);
      const before = snapshot(f);
      const current = materializeSuccessfully(f, afterCount);
      expect(current.partCount).toBe(afterCount === 0 ? 0 : Math.ceil(afterCount / 60));
      expect(readBatchOutput(f.inter, f.batch, current.partCount, current.failures).map(part => part.name))
        .toEqual(current.parts.map(path => basename(path)));
      expect(existsSync(f.receiptPath)).toBe(false);
      const nodes = current.parts.flatMap(path => JSON.parse(readFileSync(path, 'utf8')).nodes);
      expect(nodes).toHaveLength(afterCount);
      for (const name of ['batch-10.json', 'batch-10.complete.json']) expect(readFileSync(join(f.inter, name), 'utf8')).toBe(before[name]);
      const archives = readdirSync(f.inter).filter(name => name.startsWith('.batch-1-replacement-'));
      expect(archives).toHaveLength(1);
      const archived = join(f.inter, archives[0], 'previous');
      const previousNames = [...previous.parts.map(path => basename(path)), basename(f.receiptPath)].sort();
      expect(readdirSync(archived).sort()).toEqual(previousNames);
      for (const name of previousNames) expect(readFileSync(join(archived, name), 'utf8')).toBe(before[name]);
      complete(f, current);
    },
  );

  it('preserves the completed output when retry annotations fail validation', async () => {
    const f = await fixture();
    complete(f, materializeSuccessfully(f, 61));
    const before = snapshot(f);
    const invalid = materialize(f, { nodes: [], edges: [] }, true);
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain('Missing whole-file annotation');
    expect(snapshot(f)).toEqual(before);
    expect(validateFullAnalysis(f.root).analysis.status).toBe('complete');
    expect(readdirSync(f.inter).filter(name => name.startsWith('.batch-1-replacement-'))).toEqual([]);
  });

  it('preserves the previous output if a replacement destination is not a regular file', async () => {
    const f = await fixture();
    complete(f, materializeSuccessfully(f, 61));
    const before = snapshot(f);
    mkdirSync(f.outputPath);
    const result = materialize(f, annotations(60), true);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('regular file');
    for (const [name, content] of Object.entries(before)) expect(readFileSync(join(f.inter, name), 'utf8')).toBe(content);
    expect(readdirSync(f.inter).filter(name => name.startsWith('.batch-1-replacement-'))).toEqual([]);
  });
});
