import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { findPython, spawnSyncWithTimeout as spawnSync } from '../../helpers/process.mjs';
import { createProjectFixture } from '../../helpers/project-fixture.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { finalizeFull } from '../../../understand-anything-plugin/skills/understand/finalize-full.mjs';
import { completeBatch } from '../../../understand-anything-plugin/skills/understand/complete-batch.mjs';
import { computeBatches } from '../../../understand-anything-plugin/skills/understand/compute-batches.mjs';
import { materializeBatch } from '../../../understand-anything-plugin/skills/understand/materialize-batch.mjs';
import { prepareStructure } from '../../../understand-anything-plugin/skills/understand/prepare-structure.mjs';

const skill = resolve('understand-anything-plugin/skills/understand');
const save = (path, value) => writeFileSync(path, JSON.stringify(value));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
function trackFixture(f) {
  git(f.root, 'init', '-b', 'main');
  git(f.root, 'config', 'user.email', 'test@example.com');
  git(f.root, 'config', 'user.name', 'Test');
  git(f.root, 'config', 'core.autocrlf', 'false');
  git(f.root, 'add', 'a.ts', 'b.ts');
  git(f.root, 'commit', '-m', 'source baseline');
  f.graph.project.gitCommitHash = git(f.root, 'rev-parse', 'HEAD');
  save(join(f.inter, 'assembled-graph.json'), f.graph);
}
function saveRun(inter, runId = 'analysis-run') {
  save(join(inter, 'analysis-run.json'), { runId, manifestDigest: createHash('sha256').update(readFileSync(join(inter, 'batches.json'))).digest('hex') });
}
const node = path => ({ id: `file:${path}`, type: 'file', name: path, filePath: path, summary: `Module ${path}`, tags: [], complexity: 'simple' });
const run = (script, ...args) => spawnSync(process.execPath, [join(skill, script), ...args], { encoding: 'utf8' });
const python = findPython();
const merge = root => {
  const result = spawnSync(python, [join(skill, 'merge-batch-graphs.py'), root], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Merger terminated by ${result.signal}`);
  return result;
};

const buildFixture = createProjectFixture('ua-full-contract-', (root, aSource) => {
  const ua = join(root, '.ua');
  const inter = join(ua, 'intermediate');
  mkdirSync(inter, { recursive: true });
  writeFileSync(join(root, 'a.ts'), aSource);
  writeFileSync(join(root, 'b.ts'), 'export const b = 2;\n');
  const result = run('scan-project.mjs', root, join(inter, 'scan-result.json'), '--exclude-analysis-data');
  expect(result.status, result.stderr).toBe(0);
  const inventory = read(join(inter, 'scan-result.json'));
  save(join(inter, 'inventory.json'), inventory);
  save(join(inter, 'import-input.json'), { projectRoot: root, files: inventory.files });
  const extracted = run('extract-import-map.mjs', join(inter, 'import-input.json'), join(inter, 'imports.json'));
  expect(extracted.status, extracted.stderr).toBe(0);
  save(join(inter, 'narrative.json'), { name: 'fixture', description: 'Fixture', languages: ['typescript'], frameworks: [] });
  const assembled = run('assemble-scan-result.mjs', join(inter, 'inventory.json'), join(inter, 'imports.json'), join(inter, 'narrative.json'), join(inter, 'scan-result.json'));
  expect(assembled.status, assembled.stderr).toBe(0);
  const scan = read(join(inter, 'scan-result.json'));
  const manifest = {
    totalBatches: 2,
    batches: [{ batchIndex: 1, files: [scan.files.find(file => file.path === 'a.ts')] }, { batchIndex: 2, files: [scan.files.find(file => file.path === 'b.ts')] }],
  };
  save(join(inter, 'batches.json'), manifest);
  saveRun(inter);
  const graph = {
    version: '1.0.0', kind: 'codebase',
    project: { name: 'fixture', languages: ['typescript'], frameworks: [], description: 'Fixture', analyzedAt: '2026-01-01', gitCommitHash: '' },
    nodes: [node('a.ts'), node('b.ts')], edges: [], layers: [], tour: [],
  };
  for (const [index, path] of [[1, 'a.ts'], [2, 'b.ts']]) {
    save(join(inter, `batch-${index}.json`), { nodes: [node(path)], edges: [] });
    completeBatch(root, index, 1);
  }
  save(join(inter, 'assembled-graph.json'), graph);
  for (const name of ['knowledge-graph.json', 'fingerprints.json', 'meta.json']) save(join(ua, name), { previous: name });
  return { graph, manifest, scan };
});

function fixture({ aSource = 'export const a = 1;\n' } = {}) {
  const prepared = buildFixture(aSource);
  const ua = join(prepared.root, '.ua');
  return { ...prepared, ua, inter: join(ua, 'intermediate') };
}

async function expectUnpublished(fixture, message) {
  await expect(finalizeFull(fixture.root)).rejects.toThrow(message);
  for (const name of ['knowledge-graph.json', 'fingerprints.json', 'meta.json']) expect(read(join(fixture.ua, name))).toEqual({ previous: name });
}

function failSecondBatch(f) {
  rmSync(join(f.inter, 'batch-2.json'));
  const failurePath = join(f.inter, 'failures.json');
  save(failurePath, [{ stage: 'file-analysis', filePath: 'b.ts', message: 'Agent failed after two attempts' }]);
  completeBatch(f.root, 2, 0, failurePath);
  f.graph.nodes = [node('a.ts')];
  save(join(f.inter, 'assembled-graph.json'), f.graph);
}

describe('full analysis publication contract', () => {
  it('rejects configuration changes at direct full publication after completed batches', async () => {
    const fixtureData = fixture();
    const configurationPath = join(fixtureData.inter, 'analysis-config.json');
    save(configurationPath, { outputLanguage: 'en', mode: 'full' });
    await computeBatches(fixtureData.root, { configurationPath });
    expect(read(join(fixtureData.inter, 'analysis-run.json')).inputIdentity).toBeTruthy();
    await prepareStructure(fixtureData.root, { concurrency: 1 });
    const manifest = read(join(fixtureData.inter, 'batches.json'));
    for (const batch of manifest.batches) {
      const semanticPath = join(fixtureData.inter, `semantic-${batch.batchIndex}.json`);
      save(semanticPath, { nodes: batch.files.map(file => ({ id: `file:${file.path}`,
        summary: `Exports a constant from ${file.path}`, tags: [], complexity: 'simple' })), edges: [] });
      const output = materializeBatch(fixtureData.root,
        join(fixtureData.inter, `structure-${batch.batchIndex}.json`), semanticPath,
        join(fixtureData.inter, `batch-${batch.batchIndex}.json`));
      expect(output.failures).toEqual([]);
      completeBatch(fixtureData.root, batch.batchIndex, output.partCount);
    }
    const merged = merge(fixtureData.root);
    expect(merged.status, merged.stderr).toBe(0);
    const candidate = read(join(fixtureData.inter, 'assembled-graph.json'));
    candidate.project = fixtureData.graph.project;
    save(join(fixtureData.inter, 'assembled-graph.json'), candidate);
    save(configurationPath, { outputLanguage: 'zh', mode: 'full' });
    await expectUnpublished(fixtureData, 'Analysis inputs changed');
    save(configurationPath, { outputLanguage: 'en', mode: 'full' });
    await finalizeFull(fixtureData.root);
  });

  it.each(['step', 'flow', 'domain'])('keeps architecture and tour validation enabled with a %s node', type => {
    const fixtureData = fixture();
    fixtureData.graph.nodes.push({ id: `${type}:build`, type, name: 'build', summary: 'Build context', tags: ['build'], complexity: 'simple' });
    save(join(fixtureData.inter, 'assembled-graph.json'), fixtureData.graph);
    const result = run('validate-review.mjs', fixtureData.root, 'full');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Architecture layers are missing without a recorded failure');
    expect(result.stderr).toContain('Tour is missing without a recorded failure');
  });

  it('rejects cross-file source containment at full publication', async () => {
    const fixtureData = fixture();
    fixtureData.graph.edges.push({ source: 'file:a.ts', target: 'file:b.ts', type: 'contains', direction: 'forward', weight: 1 });
    save(join(fixtureData.inter, 'assembled-graph.json'), fixtureData.graph);
    await expectUnpublished(fixtureData, 'Invalid source contains relationship');
  });

  it('rejects cross-file source containment at direct review publication', async () => {
    const fixtureData = fixture();
    await finalizeFull(fixtureData.root);
    const previous = readFileSync(join(fixtureData.ua, 'knowledge-graph.json'), 'utf8');
    const graph = JSON.parse(previous);
    graph.edges.push({ source: 'file:a.ts', target: 'file:b.ts', type: 'contains', direction: 'forward', weight: 1 });
    save(join(fixtureData.inter, 'assembled-graph.json'), graph);
    expect(run('finalize-review.mjs', fixtureData.root).stderr).toContain('Invalid source contains relationship');
    expect(readFileSync(join(fixtureData.ua, 'knowledge-graph.json'), 'utf8')).toBe(previous);
  });

  it.each(['b.ts', undefined])('rejects failed-file placeholders with filePath %s before full publication', async filePath => {
    const fixtureData = fixture();
    failSecondBatch(fixtureData);
    fixtureData.graph.nodes.push({ id: 'function:b.ts:b', type: 'function', name: 'b', filePath,
      summary: 'No summary available', tags: ['untagged'], complexity: 'moderate' });
    save(join(fixtureData.inter, 'assembled-graph.json'), fixtureData.graph);
    const expected = filePath ? 'outside completed files' : 'requires filePath';
    expect(run('validate-full-analysis.mjs', fixtureData.root, join(fixtureData.inter, 'assembled-graph.json')).stderr).toContain(expected);
    expect(run('validate-review.mjs', fixtureData.root, 'full').stderr).toContain(expected);
    await expectUnpublished(fixtureData, expected);
  });

  it.each(['b.ts', undefined])('rejects failed-file placeholders with filePath %s during published review', async filePath => {
    const fixtureData = fixture();
    failSecondBatch(fixtureData);
    await finalizeFull(fixtureData.root);
    const previous = readFileSync(join(fixtureData.ua, 'knowledge-graph.json'), 'utf8');
    const reviewed = JSON.parse(previous);
    reviewed.nodes.push({ id: 'function:b.ts:b', type: 'function', name: 'b', filePath,
      summary: 'No summary available', tags: ['untagged'], complexity: 'moderate' });
    save(join(fixtureData.inter, 'assembled-graph.json'), reviewed);
    const expected = filePath ? 'outside completed files' : 'requires filePath';
    expect(run('validate-review.mjs', fixtureData.root, 'published').stderr).toContain(expected);
    expect(run('finalize-review.mjs', fixtureData.root).stderr).toContain(expected);
    expect(readFileSync(join(fixtureData.ua, 'knowledge-graph.json'), 'utf8')).toBe(previous);
  });

  it('carries verified failure coverage to the reviewer and permits grounded completed-file recovery', async () => {
    const fixtureData = fixture({ aSource: 'export function a() { return 1; }\n' });
    failSecondBatch(fixtureData);
    const validated = run('validate-full-analysis.mjs', fixtureData.root);
    expect(validated.status, validated.stderr).toBe(0);
    expect(read(join(fixtureData.inter, 'analysis-failures.json'))).toEqual({
      runId: 'analysis-run', failedFiles: ['b.ts'], completedFiles: ['a.ts'],
      failures: [{ stage: 'file-analysis', filePath: 'b.ts', message: 'Agent failed after two attempts' }],
    });
    fixtureData.graph.nodes.push({ id: 'function:a.ts:a', type: 'function', name: 'a', filePath: 'a.ts',
      summary: 'Returns one', tags: ['function'], complexity: 'simple' });
    save(join(fixtureData.inter, 'assembled-graph.json'), fixtureData.graph);
    await finalizeFull(fixtureData.root);
    const published = read(join(fixtureData.ua, 'knowledge-graph.json'));
    expect(published.nodes.map(item => item.filePath)).toEqual(['a.ts', 'a.ts']);
    expect(published.analysis.completedFiles).toEqual(['a.ts']);
    expect(published.analysis.status).toBe('partial');
  });

  it('rejects a stable dirty source snapshot as a Git baseline', async () => {
    const f = fixture();
    trackFixture(f);
    writeFileSync(join(f.root, 'a.ts'), 'export const a = 99;\n');
    expect(run('scan-project.mjs', f.root, join(f.inter, 'inventory.json'), '--exclude-analysis-data').status).toBe(0);
    expect(run('assemble-scan-result.mjs', join(f.inter, 'inventory.json'), join(f.inter, 'imports.json'), join(f.inter, 'narrative.json'), join(f.inter, 'scan-result.json')).status).toBe(0);
    await expectUnpublished(f, 'Working tree has relevant uncommitted changes');
  });

  it('rechecks the source after the initial publication scan', async () => {
    const f = fixture();
    let changed = false;
    const watcher = watch(f.inter, (_event, name) => {
      if (String(name) === 'publication-scan.json' && !changed) {
        changed = true;
        writeFileSync(join(f.root, 'a.ts'), 'export const a = 99;\n');
      }
    });
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [join(skill, 'finalize-full.mjs'), f.root]);
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('error', reject);
      child.on('close', status => { watcher.close(); resolve({ status, stderr }); });
    });
    expect(changed).toBe(true);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Source inventory changed');
    for (const name of ['knowledge-graph.json', 'fingerprints.json', 'meta.json']) expect(read(join(f.ua, name))).toEqual({ previous: name });
  });

  it('reviews an unchanged source baseline after a generated-artifact-only commit', async () => {
    const f = fixture();
    trackFixture(f);
    for (const phase of ['architecture', 'tour']) expect(run('record-phase-failure.mjs', f.root, phase, 'Phase unavailable').status).toBe(0);
    await finalizeFull(f.root);
    const baseline = readFileSync(join(f.ua, 'fingerprints.json'), 'utf8');
    const meta = readFileSync(join(f.ua, 'meta.json'), 'utf8');
    git(f.root, 'add', '.ua/knowledge-graph.json');
    git(f.root, 'commit', '-m', 'publish graph');
    const candidate = read(join(f.ua, 'knowledge-graph.json'));
    candidate.nodes[0].summary = 'Reviewed source';
    save(join(f.inter, 'assembled-graph.json'), candidate);
    const validated = run('validate-review.mjs', f.root, 'published');
    expect(validated.status, validated.stderr).toBe(0);
    const result = run('finalize-review.mjs', f.root);
    expect(result.status, result.stderr).toBe(0);
    expect(read(join(f.ua, 'knowledge-graph.json')).project.gitCommitHash).toBe(f.graph.project.gitCommitHash);
    expect(readFileSync(join(f.ua, 'fingerprints.json'), 'utf8')).toBe(baseline);
    expect(readFileSync(join(f.ua, 'meta.json'), 'utf8')).toBe(meta);
  });

  it('validates accounted omissions and publishes after a failed optional reviewer without review.json', async () => {
    const f = fixture();
    failSecondBatch(f);
    for (const phase of ['architecture', 'tour', 'review']) {
      expect(run('record-phase-failure.mjs', f.root, phase, 'Agent failed after two attempts').status).toBe(0);
    }
    const validated = run('validate-review.mjs', f.root, 'full');
    expect(validated.status, validated.stderr).toBe(0);
    expect(read(join(f.inter, 'review-validation.json'))).toMatchObject({ runId: 'analysis-run', issues: [], analysis: { status: 'partial', completedFiles: ['a.ts'] } });
    await finalizeFull(f.root);
    save(join(f.inter, 'assembled-graph.json'), read(join(f.ua, 'knowledge-graph.json')));
    expect(run('validate-review.mjs', f.root, 'published').status).toBe(0);
    expect(run('finalize-review.mjs', f.root, '--failure', 'Reviewer unavailable').status).toBe(0);
    expect(read(join(f.ua, 'knowledge-graph.json')).analysis.failures.map(failure => failure.stage)).toEqual(['file-analysis', 'architecture', 'tour', 'review']);
  });

  it('rejects unrecorded, stale, and forged review completeness exemptions', async () => {
    const f = fixture();
    expect(run('validate-review.mjs', f.root, 'full').stderr).toContain('without a recorded failure');
    for (const phase of ['architecture', 'tour']) expect(run('record-phase-failure.mjs', f.root, phase, 'Failed phase').status).toBe(0);
    const phases = read(join(f.inter, 'phase-failures.json'));
    save(join(f.inter, 'phase-failures.json'), { ...phases, runId: 'stale-run' });
    expect(run('validate-review.mjs', f.root, 'full').stderr).toContain('different analysis run');
    save(join(f.inter, 'phase-failures.json'), phases);
    await finalizeFull(f.root);
    const candidate = read(join(f.ua, 'knowledge-graph.json'));
    candidate.analysis.failures.push({ stage: 'review', message: 'Forged exemption' });
    save(join(f.inter, 'assembled-graph.json'), candidate);
    expect(run('validate-review.mjs', f.root, 'published').stderr).toContain('preserve the published commit and analysis report');
  });

  it('requires explicit failure coverage for reported import parser errors', async () => {
    const f = fixture();
    f.scan.importFailures = [{ path: 'b.ts', stage: 'file-analyze', message: 'Import parser failed' }];
    save(join(f.inter, 'scan-result.json'), f.scan);
    expect(run('validate-full-analysis.mjs', f.root).stderr).toContain('import parser failures require explicit failed-file coverage');
    failSecondBatch(f);
    expect(run('validate-full-analysis.mjs', f.root).stderr).toContain('original structure error');
    const failuresPath = join(f.inter, 'failures.json');
    save(failuresPath, [{ stage: 'structure', filePath: 'b.ts', message: 'Another reason' }]);
    completeBatch(f.root, 2, 0, failuresPath);
    expect(run('validate-full-analysis.mjs', f.root).stderr).toContain('original structure error');
    save(failuresPath, [{ stage: 'structure', filePath: 'b.ts', message: 'Import parser failed' }]);
    completeBatch(f.root, 2, 0, failuresPath);
    await finalizeFull(f.root);
    expect(read(join(f.ua, 'knowledge-graph.json')).analysis).toMatchObject({ status: 'partial', expectedFiles: ['a.ts', 'b.ts'], completedFiles: ['a.ts'] });
    expect(read(join(f.ua, 'knowledge-graph.json')).analysis.failures).toEqual([{ stage: 'structure', filePath: 'b.ts', message: 'Import parser failed' }]);
  });

  it('retains successful files within a partially failed batch', async () => {
    const f = fixture();
    f.manifest.batches[0].files.push(...f.manifest.batches[1].files);
    f.manifest.batches.pop();
    f.manifest.totalBatches = 1;
    save(join(f.inter, 'batches.json'), f.manifest);
    saveRun(f.inter);
    rmSync(join(f.inter, 'batch-2.json'));
    rmSync(join(f.inter, 'batch-2.complete.json'));
    save(join(f.inter, 'failures.json'), [{ stage: 'structure', filePath: 'b.ts', message: 'Parser failed' }]);
    completeBatch(f.root, 1, 1, join(f.inter, 'failures.json'));
    f.graph.nodes = [node('a.ts')];
    save(join(f.inter, 'assembled-graph.json'), f.graph);
    await finalizeFull(f.root);
    expect(read(join(f.ua, 'knowledge-graph.json')).analysis.completedFiles).toEqual(['a.ts']);
  });

  it('persists a failed review and clears only the review failure after recovery', async () => {
    const f = fixture();
    failSecondBatch(f);
    await finalizeFull(f.root);
    const before = read(join(f.ua, 'knowledge-graph.json'));
    const baseline = readFileSync(join(f.ua, 'fingerprints.json'), 'utf8');
    save(join(f.inter, 'assembled-graph.json'), { nodes: 'invalid review output' });
    const failed = run('finalize-review.mjs', f.root, '--failure', '  Reviewer timed out\n');
    expect(failed.status, failed.stderr).toBe(0);
    const reviewed = read(join(f.ua, 'knowledge-graph.json'));
    expect(reviewed.nodes).toEqual(before.nodes);
    expect(reviewed.analysis.failures.map(item => item.stage)).toEqual(['file-analysis', 'review']);
    expect(reviewed.analysis.failures.at(-1).message).toBe('Reviewer timed out');
    save(join(f.inter, 'assembled-graph.json'), reviewed);
    expect(run('finalize-review.mjs', f.root).status).toBe(0);
    expect(read(join(f.ua, 'knowledge-graph.json')).analysis).toEqual(before.analysis);
    expect(readFileSync(join(f.ua, 'fingerprints.json'), 'utf8')).toBe(baseline);
  });

  it('publishes successful batches with durable failures and fingerprints only for completed files', async () => {
    const f = fixture();
    failSecondBatch(f);
    const merged = merge(f.root);
    expect(merged.status, merged.stderr).toBe(0);
    save(join(f.inter, 'assembled-graph.json'), { ...f.graph, ...read(join(f.inter, 'assembled-graph.json')) });
    await finalizeFull(f.root);
    const published = read(join(f.ua, 'knowledge-graph.json'));
    expect(published.analysis).toMatchObject({ status: 'partial', expectedFiles: ['a.ts', 'b.ts'], completedFiles: ['a.ts'] });
    expect(published.analysis.failures[0]).toMatchObject({ filePath: 'b.ts', message: 'Agent failed after two attempts' });
    expect(Object.keys(read(join(f.ua, 'fingerprints.json')).files)).toEqual(['a.ts']);
    expect(read(join(f.ua, 'meta.json')).analyzedFiles).toBe(1);
    save(join(f.inter, 'assembled-graph.json'), published);
    expect(run('finalize-review.mjs', f.root).status).toBe(0);
    delete published.analysis;
    save(join(f.inter, 'assembled-graph.json'), published);
    expect(run('finalize-review.mjs', f.root).stderr).toContain('preserve the published analysis report');
  });

  it('requires explicit failure coverage and rejects stale outputs for failed files', async () => {
    const f = fixture();
    const path = join(f.inter, 'failures.json');
    save(path, [{ stage: 'file-analysis', filePath: 'foreign.ts', message: 'Failed' }]);
    expect(run('complete-batch.mjs', f.root, '2', '0', path).stderr).toContain('assigned file');
    save(path, [{ stage: 'file-analysis', filePath: 'b.ts', message: 'Failed' }]);
    expect(run('complete-batch.mjs', f.root, '2', '1', path).status).not.toBe(0);
    failSecondBatch(f);
    f.graph.nodes.push(node('b.ts'));
    save(join(f.inter, 'assembled-graph.json'), f.graph);
    await expectUnpublished(f);
  });

  it('publishes available file results when architecture and tour fail', async () => {
    const f = fixture();
    for (const phase of ['architecture', 'tour']) {
      const recorded = run('record-phase-failure.mjs', f.root, phase, 'Agent timed out after two attempts');
      expect(recorded.status, recorded.stderr).toBe(0);
    }
    await finalizeFull(f.root);
    const graph = read(join(f.ua, 'knowledge-graph.json'));
    expect(graph.analysis.status).toBe('partial');
    expect(graph.analysis.completedFiles).toHaveLength(2);
    expect(graph.analysis.failures.map(item => item.stage)).toEqual(['architecture', 'tour']);
    expect(graph.layers).toEqual([]);
    expect(graph.tour).toEqual([]);
  });

  it('does not replace the published graph when every batch failed', async () => {
    const f = fixture();
    failSecondBatch(f);
    rmSync(join(f.inter, 'batch-1.json'));
    save(join(f.inter, 'failures.json'), [{ stage: 'structure', filePath: 'a.ts', message: 'Parser failed' }]);
    completeBatch(f.root, 1, 0, join(f.inter, 'failures.json'));
    f.graph.nodes = [];
    save(join(f.inter, 'assembled-graph.json'), f.graph);
    await expectUnpublished(f, 'No files completed analysis');
  });

  it('rejects a completely missing batch at merge and publication', async () => {
    const f = fixture();
    rmSync(join(f.inter, 'batch-2.json'));
    const result = merge(f.root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('batch 2: output parts: missing');
    await expectUnpublished(f);
  });

  it('requires a completion receipt even when file nodes are present', async () => {
    const f = fixture();
    rmSync(join(f.inter, 'batch-2.complete.json'));
    await expectUnpublished(f);
  });

  it('rejects receipts from an earlier run', async () => {
    const f = fixture();
    saveRun(f.inter, 'next-analysis');
    await expectUnpublished(f, 'different run');
  });

  it('rejects changed output after the completion receipt', async () => {
    const f = fixture();
    save(join(f.inter, 'batch-2.json'), { nodes: [node('b.ts')], edges: [], modified: true });
    await expectUnpublished(f, 'output changed after completion');
  });

  it.each(['batch-01.json', 'batch-01-part-2.json', 'batch-1-part-02.json', 'batch-1-part-0.json', 'batch-01.complete.json'])('rejects unreceipted noncanonical output %s', async name => {
    const f = fixture();
    save(join(f.inter, name), { nodes: [{ ...node('a.ts'), summary: 'Unverified output' }], edges: [] });
    const result = merge(f.root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`Unexpected batch output: ${name}`);
    await expectUnpublished(f, `Unexpected batch output: ${name}`);
  });

  it('rejects an omitted scan path even when the original content digest is retained', async () => {
    const f = fixture();
    f.scan.files = f.scan.files.filter(file => file.path !== 'b.ts');
    f.scan.totalFiles = 1;
    delete f.scan.importMap['b.ts'];
    delete f.scan.namespaceImportMap?.['b.ts'];
    save(join(f.inter, 'scan-result.json'), f.scan);
    f.manifest.batches.pop();
    f.manifest.totalBatches = 1;
    save(join(f.inter, 'batches.json'), f.manifest);
    saveRun(f.inter);
    rmSync(join(f.inter, 'batch-2.json'));
    rmSync(join(f.inter, 'batch-2.complete.json'));
    f.graph.nodes.pop();
    save(join(f.inter, 'assembled-graph.json'), f.graph);
    await expectUnpublished(f, 'Scan inventory: missing [b.ts]');
  });

  it('rejects a missing last part even when its whole-file node is in the first part', async () => {
    const f = fixture();
    rmSync(join(f.inter, 'batch-1.json'));
    save(join(f.inter, 'batch-1-part-1.json'), { nodes: [node('a.ts')], edges: [] });
    const completion = run('complete-batch.mjs', f.root, '1', '2');
    expect(completion.status).not.toBe(0);
    expect(completion.stderr).toContain('output parts: missing');
    await expectUnpublished(f);
  });

  it('checks the expected inventory independently of existing batch outputs', async () => {
    const f = fixture();
    f.manifest.batches.pop();
    f.manifest.totalBatches = 1;
    save(join(f.inter, 'batches.json'), f.manifest);
    saveRun(f.inter);
    await expectUnpublished(f, 'Batch manifest inventory: missing [b.ts]');
  });

  it('rejects a whole-file omission introduced after merge', async () => {
    const f = fixture();
    f.graph.nodes.pop();
    save(join(f.inter, 'assembled-graph.json'), f.graph);
    await expectUnpublished(f, 'whole-file coverage: missing [b.ts]');
  });

  it('rejects graph validation data loss before publication', async () => {
    const f = fixture();
    f.graph.edges.push({ source: 'file:a.ts', target: 'missing', type: 'imports', direction: 'forward', weight: 1 });
    save(join(f.inter, 'assembled-graph.json'), f.graph);
    await expectUnpublished(f, 'Graph validation failed');
  });

  it.each(['edit', 'add', 'delete'])('rejects source inventory %s after analysis', async operation => {
    const f = fixture();
    if (operation === 'edit') writeFileSync(join(f.root, 'a.ts'), 'export const a = 99;\n');
    if (operation === 'add') writeFileSync(join(f.root, 'c.ts'), 'export const c = 3;\n');
    if (operation === 'delete') rmSync(join(f.root, 'b.ts'));
    await expectUnpublished(f, 'Source inventory changed');
  });

  it('publishes a complete validated graph and matching baseline', () => {
    const f = fixture();
    expect(merge(f.root).status).toBe(0);
    const assembled = read(join(f.inter, 'assembled-graph.json'));
    save(join(f.inter, 'assembled-graph.json'), { ...f.graph, ...assembled });
    const result = run('finalize-full.mjs', f.root);
    expect(result.status, result.stderr).toBe(0);
    expect(read(join(f.ua, 'knowledge-graph.json')).nodes).toEqual(f.graph.nodes);
    expect(Object.keys(read(join(f.ua, 'fingerprints.json')).files).sort()).toEqual(['a.ts', 'b.ts']);
    expect(read(join(f.ua, 'meta.json')).analyzedFiles).toBe(2);
  });

  it('runs real batching through completion, merge, and publication', () => {
    const f = fixture();
    save(join(f.inter, 'incremental-plan.json'), { action: 'PARTIAL_UPDATE' });
    save(join(f.inter, 'batch-existing.json'), { nodes: [node('stale.ts')], edges: [] });
    const batched = run('compute-batches.mjs', f.root);
    expect(batched.status, batched.stderr).toBe(0);
    for (const batch of read(join(f.inter, 'batches.json')).batches) {
      save(join(f.inter, `batch-${batch.batchIndex}.json`), { nodes: batch.files.map(file => node(file.path)), edges: [] });
      expect(run('complete-batch.mjs', f.root, String(batch.batchIndex), '1').status).toBe(0);
    }
    expect(merge(f.root).status).toBe(0);
    save(join(f.inter, 'assembled-graph.json'), { ...f.graph, ...read(join(f.inter, 'assembled-graph.json')) });
    const result = run('finalize-full.mjs', f.root);
    expect(result.status, result.stderr).toBe(0);
  });

  it('publishes a reviewed graph against the saved baseline without batch receipts', async () => {
    const f = fixture();
    await finalizeFull(f.root);
    const baseline = readFileSync(join(f.ua, 'fingerprints.json'), 'utf8');
    const meta = readFileSync(join(f.ua, 'meta.json'), 'utf8');
    const reviewed = read(join(f.ua, 'knowledge-graph.json'));
    reviewed.nodes[0].summary = 'Reviewed module';
    save(join(f.inter, 'assembled-graph.json'), reviewed);
    rmSync(join(f.inter, 'batch-1.complete.json'));
    const result = run('finalize-review.mjs', f.root);
    expect(result.status, result.stderr).toBe(0);
    expect(read(join(f.ua, 'knowledge-graph.json')).nodes[0].summary).toBe('Reviewed module');
    expect(readFileSync(join(f.ua, 'fingerprints.json'), 'utf8')).toBe(baseline);
    expect(readFileSync(join(f.ua, 'meta.json'), 'utf8')).toBe(meta);
  });

  it('rejects review publication after source changes', async () => {
    const f = fixture();
    await finalizeFull(f.root);
    const published = readFileSync(join(f.ua, 'knowledge-graph.json'), 'utf8');
    writeFileSync(join(f.inter, 'assembled-graph.json'), published);
    writeFileSync(join(f.root, 'a.ts'), 'export const a = 100;\n');
    const result = run('finalize-review.mjs', f.root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Source inventory changed');
    expect(readFileSync(join(f.ua, 'knowledge-graph.json'), 'utf8')).toBe(published);
  });
});
