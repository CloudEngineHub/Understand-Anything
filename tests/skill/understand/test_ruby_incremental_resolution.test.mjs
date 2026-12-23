import { afterEach, describe, expect, it } from 'vitest';
import { execFileSyncWithTimeout as execFileSync, spawnSyncWithTimeout as spawnSync } from '../../helpers/process.mjs';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProject } from '../../../understand-anything-plugin/skills/understand/scan-project.mjs';
import { extractImportMap } from '../../../understand-anything-plugin/skills/understand/extract-import-map.mjs';
import { assembleScanResult } from '../../../understand-anything-plugin/skills/understand/scan-result-contract.mjs';
import { computeBatches } from '../../../understand-anything-plugin/skills/understand/compute-batches.mjs';
import { prepareStructure } from '../../../understand-anything-plugin/skills/understand/prepare-structure.mjs';
import { materializeBatch } from '../../../understand-anything-plugin/skills/understand/materialize-batch.mjs';
import { completeBatch } from '../../../understand-anything-plugin/skills/understand/complete-batch.mjs';
import { completeIncrementalBatch } from '../../../understand-anything-plugin/skills/understand/analysis-resume.mjs';
import { prepareIncremental } from '../../../understand-anything-plugin/skills/understand/prepare-incremental.mjs';
import { finalizeFull } from '../../../understand-anything-plugin/skills/understand/finalize-full.mjs';
import { finalizeIncremental } from '../../../understand-anything-plugin/skills/understand/finalize-incremental.mjs';

const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin/skills/understand');
const python = process.platform === 'win32' ? 'python' : 'python3';
const roots = [];
const clientPath = 'app/controllers/client.rb';
const targetPath = 'app/models/target.rb';
const readJson = filename => JSON.parse(readFileSync(filename, 'utf8'));
const writeJson = (filename, value) => writeFileSync(filename, JSON.stringify(value));

function writeSource(root, filename, content) {
  const destination = join(root, filename);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, content);
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function commit(root, message) {
  git(root, 'add', '-A');
  git(root, 'commit', '-m', message);
  return git(root, 'rev-parse', 'HEAD');
}

function helper(root, script, ...args) {
  return execFileSync(process.execPath, [join(skillDir, script), ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function merge(root) {
  execFileSync(python, [join(skillDir, 'merge-batch-graphs.py'), root], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function completeBatches(root, incremental, cli) {
  const intermediate = join(root, '.ua', 'intermediate');
  if (cli) helper(root, 'prepare-structure.mjs', root, '1');
  else await prepareStructure(root, { concurrency: 1 });
  const schedule = readJson(join(intermediate, 'analysis-schedule.json'));
  for (const batch of schedule.batches) {
    const structurePath = join(intermediate, batch.structurePath);
    const structure = readJson(structurePath);
    expect(structure.failures).toEqual([]);
    const nodes = structure.results.flatMap(file => {
      const source = readFileSync(join(root, file.path), 'utf8');
      const sourceLines = source.split('\n');
      const wholeType = file.fileCategory === 'docs' ? 'document' : 'file';
      return [{ id: `${wholeType}:${file.path}`, summary: source.trim(), tags: [], complexity: 'simple' },
        ...[['classes', 'class'], ['functions', 'function']].flatMap(([field, type]) =>
          (file[field] ?? []).map(declaration => ({ id: `${type}:${file.path}:${declaration.name}`,
            summary: sourceLines.slice(declaration.startLine - 1, declaration.endLine).join('\n').trim(),
            tags: [], complexity: 'simple' })))];
    });
    const annotationsPath = join(intermediate, `semantic-${batch.batchIndex}.json`);
    writeJson(annotationsPath, { nodes, edges: [] });
    const outputPath = join(intermediate, `batch-${batch.batchIndex}.json`);
    const output = cli
      ? JSON.parse(helper(root, 'materialize-batch.mjs', root, structurePath, annotationsPath, outputPath))
      : materializeBatch(root, structurePath, annotationsPath, outputPath);
    expect(output.failures).toEqual([]);
    if (cli) helper(root, incremental ? 'complete-incremental-batch.mjs' : 'complete-batch.mjs', root, String(batch.batchIndex), String(output.partCount));
    else if (incremental) completeIncrementalBatch(root, batch.batchIndex, output.partCount);
    else completeBatch(root, batch.batchIndex, output.partCount);
  }
}

async function fixture(overrides = {}, { omitTarget = false, cli = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ua-ruby-incremental-'));
  roots.push(root);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Ruby Incremental Test');
  git(root, 'config', 'core.autocrlf', 'false');
  const sources = {
    '.gitignore': '.ua/\n',
    'README.md': '# Ruby dependency fixture\nTracks Ruby constant resolution.\n',
    'config/application.rb': 'module Example; end\n',
    [clientPath]: 'class Client\n  def run\n    Target.new\n  end\nend\n',
    [targetPath]: 'class Target; end\n',
    'app/models/anchor.rb': 'class Anchor; end\n',
    'app/models/reference.rb': 'class Reference; end\n',
    ...overrides,
  };
  if (omitTarget) delete sources[targetPath];
  for (const [filename, content] of Object.entries(sources)) writeSource(root, filename, content);
  const baseCommit = commit(root, 'Ruby baseline');
  const dataDir = join(root, '.ua');
  const intermediate = join(dataDir, 'intermediate');
  mkdirSync(intermediate, { recursive: true });
  const inventoryPath = join(intermediate, 'inventory.json');
  if (cli) helper(root, 'scan-project.mjs', root, inventoryPath, '--exclude-analysis-data');
  else writeJson(inventoryPath, scanProject(root, { excludeAnalysisData: true }));
  const inventory = readJson(inventoryPath);
  const inputPath = join(intermediate, 'import-input.json');
  const importsPath = join(intermediate, 'imports.json');
  writeJson(inputPath, { projectRoot: root, files: inventory.files });
  if (cli) helper(root, 'extract-import-map.mjs', inputPath, importsPath);
  else await extractImportMap(readJson(inputPath), importsPath);
  expect(readJson(importsPath).failures).toEqual([]);
  const narrative = { name: 'Ruby dependency fixture', description: 'Tracks Ruby constant resolution.', languages: ['ruby', 'markdown'], frameworks: [] };
  const narrativePath = join(intermediate, 'narrative.json');
  writeJson(narrativePath, narrative);
  if (cli) {
    helper(root, 'assemble-scan-result.mjs', inventoryPath, importsPath, narrativePath, join(intermediate, 'scan-result.json'));
    helper(root, 'compute-batches.mjs', root);
  } else {
    writeJson(join(intermediate, 'scan-result.json'), assembleScanResult(inventory, readJson(importsPath), narrative));
    await computeBatches(root);
  }
  await completeBatches(root, false, cli);
  merge(root);
  const candidatePath = join(intermediate, 'assembled-graph.json');
  const graph = readJson(candidatePath);
  graph.project = { ...narrative, analyzedAt: '2026-12-20T00:00:00.000Z', gitCommitHash: baseCommit };
  graph.layers = [{ id: 'layer:ruby', name: 'Ruby source', description: 'Current fixture source', nodeIds: graph.nodes.map(node => node.id) }];
  graph.tour = [];
  writeJson(candidatePath, graph);
  if (cli) helper(root, 'finalize-full.mjs', root);
  else await finalizeFull(root);
  const read = filename => readJson(join(intermediate, filename));
  const published = () => readJson(join(dataDir, 'knowledge-graph.json'));
  const artifacts = () => ['knowledge-graph.json', 'fingerprints.json', 'meta.json'].map(name => readFileSync(join(dataDir, name), 'utf8'));
  const prepare = async () => {
    if (cli) helper(root, 'prepare-incremental.mjs', root, baseCommit);
    else await prepareIncremental(root, baseCommit);
    return { plan: read('incremental-plan.json'), scan: read('scan-result.json') };
  };
  const publish = async plan => {
    if (plan.filesToAnalyze.length) {
      if (cli) helper(root, 'compute-batches.mjs', root, `--changed-files=${join(intermediate, 'changed-files.json')}`);
      else await computeBatches(root, { changedFiles: new Set(read('changed-files.json')) });
      await completeBatches(root, true, cli);
    }
    merge(root);
    if (plan.rerunArchitecture) writeJson(join(intermediate, 'layers.json'), []);
    if (plan.rerunTour) writeJson(join(intermediate, 'tour.json'), []);
    if (cli) helper(root, 'finalize-incremental.mjs', root);
    else await finalizeIncremental(root);
    expect(published().analysis.status).toBe('complete');
    expect(published().project.gitCommitHash).toBe(git(root, 'rev-parse', 'HEAD'));
  };
  return { root, baseCommit, intermediate, read, prepare, publish, published, artifacts };
}

function importsFrom(graph, sourcePath) {
  const paths = new Map(graph.nodes.map(node => [node.id, node.filePath]));
  return graph.edges.filter(edge => edge.type === 'imports' && paths.get(edge.source) === sourcePath)
    .map(edge => paths.get(edge.target)).sort();
}

async function assertRefresh(current, expected, changedPaths) {
  const originalClient = git(current.root, 'show', `${current.baseCommit}:${clientPath}`);
  const { plan, scan } = await current.prepare();
  expect(readFileSync(join(current.root, clientPath), 'utf8').trim()).toBe(originalClient);
  expect(plan.filesToAnalyze).not.toContain(clientPath);
  expect(scan.importMap[clientPath]).toEqual(expected);
  expect(plan.importMapRefreshPaths).toEqual(scan.files.map(file => file.path).sort());
  expect(scan.importFailures).toEqual([]);
  expect(plan.preparedFailures).toEqual([]);
  for (const changedPath of changedPaths) expect(plan.filesToReanalyze).toContain(changedPath);
  await current.publish(plan);
  expect(importsFrom(current.published(), clientPath)).toEqual(expected);
  return { plan, scan };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Ruby incremental resolution context', () => {
  it.each([false, true])('refreshes an unchanged importer after a declaration rename (initially resolved=%s)', async initiallyResolved => {
    const current = await fixture({ [targetPath]: initiallyResolved ? 'class Target; end\n' : 'class Previous; end\n' });
    expect(importsFrom(current.published(), clientPath)).toEqual(initiallyResolved ? [targetPath] : []);
    writeSource(current.root, targetPath, initiallyResolved ? 'class Replacement; end\n' : 'class Target; end\n');
    commit(current.root, 'rename declaration without changing file inventory');
    await assertRefresh(current, initiallyResolved ? [] : [targetPath], [targetPath]);
  }, 90_000);

  it('refreshes an unchanged importer after Rails inflections change', async () => {
    const inflectionsPath = 'config/initializers/inflections.rb';
    const servicePath = 'app/services/api_client.rb';
    const current = await fixture({
      [clientPath]: 'class Client\n  def run\n    APIClient.new\n  end\nend\n',
      [servicePath]: 'class APIClient; end\n',
      [inflectionsPath]: 'ActiveSupport::Inflector.inflections(:en) { |inflect| inflect.acronym "API" }\n',
    });
    expect(importsFrom(current.published(), clientPath)).toEqual([servicePath]);
    writeSource(current.root, inflectionsPath, 'ActiveSupport::Inflector.inflections(:en) { |inflect| inflect.acronym "HTTP" }\n');
    commit(current.root, 'change Rails acronym configuration');
    await assertRefresh(current, [], [inflectionsPath]);
  }, 90_000);

  it.each(['config/application.rb', 'tasks/autoload.rake'])('refreshes an unchanged importer after loader roots change in %s', async loaderPath => {
    const current = await fixture({
      [clientPath]: 'class Client\n  def run\n    Report.new\n  end\nend\n',
      [loaderPath]: 'config.autoload_paths << Rails.root.join("extras")\n',
      'extras/report.rb': 'class Report; end\n',
      'alternate/report.rb': 'class Report; end\n',
    });
    expect(importsFrom(current.published(), clientPath)).toEqual(['extras/report.rb']);
    writeSource(current.root, loaderPath, 'config.autoload_paths << Rails.root.join("alternate")\n');
    commit(current.root, 'change Ruby loader root');
    await assertRefresh(current, ['alternate/report.rb'], [loaderPath]);
  }, 90_000);

  it.each(['delete', 'rename', 'add'])('refreshes unchanged importers after a declaration file %s', async operation => {
    const current = await fixture({}, { omitTarget: operation === 'add' });
    expect(importsFrom(current.published(), clientPath)).toEqual(operation === 'add' ? [] : [targetPath]);
    if (operation === 'delete') unlinkSync(join(current.root, targetPath));
    else if (operation === 'rename') {
      mkdirSync(join(current.root, 'app/services'), { recursive: true });
      renameSync(join(current.root, targetPath), join(current.root, 'app/services/target.rb'));
    } else writeSource(current.root, targetPath, 'class Target; end\n');
    commit(current.root, `${operation} Ruby declaration file`);
    const expected = operation === 'delete' ? [] : [operation === 'rename' ? 'app/services/target.rb' : targetPath];
    const { plan, scan } = await assertRefresh(current, expected, expected);
    if (operation !== 'add') {
      expect(plan.deletedFiles).toContain(targetPath);
      expect(scan.importMap).not.toHaveProperty(targetPath);
      expect(current.published().nodes.some(node => node.filePath === targetPath)).toBe(false);
    }
  }, 90_000);

  it('preserves selective import refresh for unrelated documentation changes', async () => {
    const current = await fixture();
    writeSource(current.root, 'README.md', '# Ruby dependency fixture\nUpdated project documentation.\n');
    commit(current.root, 'update documentation');
    const { plan, scan } = await current.prepare();
    expect(plan.importMapRefreshPaths).toEqual(['README.md']);
    expect(scan.importMap[clientPath]).toEqual([targetPath]);
    await current.publish(plan);
    expect(importsFrom(current.published(), clientPath)).toEqual([targetPath]);
  }, 90_000);

  it('stops invalid Ruby loader context without changing the published baseline', async () => {
    const current = await fixture({}, { cli: true });
    const before = current.artifacts();
    writeSource(current.root, 'config/application.rb', 'config.autoload_paths << Rails.root.join("../outside")\n');
    commit(current.root, 'introduce invalid loader context');
    const result = spawnSync(process.execPath, [join(skillDir, 'prepare-incremental.mjs'), current.root, current.baseCommit], { cwd: current.root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Ruby autoload path escapes projectRoot');
    expect(current.artifacts()).toEqual(before);
  }, 90_000);
});
