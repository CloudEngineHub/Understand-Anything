import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { serialize, deserialize } from 'node:v8';
import { verifyCoreBuild } from './core-build.mjs';
import { LanguageRegistry } from '../../packages/core/dist/languages/language-registry.js';
import { PluginRegistry } from '../../packages/core/dist/plugins/registry.js';
import { resolveUaDir } from '../../packages/core/dist/persistence/data-directory.js';
import { analyzeFileWithOutcomes, isValidStructuralAnalysis, isValidCallGraph } from '../../skills/understand/extract-structure-result.mjs';

const coreRoot = fileURLToPath(new URL('../../packages/core/', import.meta.url));
let coreBuild = verifyCoreBuild(coreRoot);
const { BLOCK_GRAMMARS } = await import('../../packages/core/dist/plugins/parsers/block-grammars.js');
const require = createRequire(join(coreRoot, 'package.json'));
const languages = LanguageRegistry.createDefault();
const registries = new Map();
const languageVersions = new Map();
let analyzerVersion;

export function refreshAnalysisRuntime() {
  coreBuild = verifyCoreBuild(coreRoot);
  analyzerVersion = undefined;
  languageVersions.clear();
  registries.clear();
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function version() {
  if (analyzerVersion) return analyzerVersion;
  const hash = createHash('sha256');
  hash.update(process.versions.v8);
  hash.update(coreBuild.output);
  hash.update(readFileSync(new URL(import.meta.url)));
  hash.update(readFileSync(new URL('../../skills/understand/extract-structure-result.mjs', import.meta.url)));
  const dependencies = JSON.parse(readFileSync(join(coreRoot, 'package.json'), 'utf8')).dependencies;
  for (const name of Object.keys(dependencies).sort()) {
    if (name.startsWith('tree-sitter-') || name.startsWith('@tree-sitter-') || name.startsWith('@understand-anything/')) continue;
    let directory = dirname(require.resolve(name));
    while (!existsSync(join(directory, 'package.json'))) {
      const parent = dirname(directory);
      if (parent === directory) throw new Error(`Package metadata unavailable for ${name}`);
      directory = parent;
    }
    hash.update(name).update(readFileSync(join(directory, 'package.json')));
  }
  analyzerVersion = hash.digest('hex');
  return analyzerVersion;
}

function fingerprintGrammar(hash, specifier) {
  hash.update(specifier);
  const installed = require.resolve.paths(specifier).some(directory => existsSync(join(directory, specifier)));
  hash.update(installed ? readFileSync(require.resolve(specifier)) : 'missing');
}

function parserVersion(config) {
  const id = config?.id ?? 'unsupported';
  if (languageVersions.has(id)) return languageVersions.get(id);
  const hash = createHash('sha256').update(version());
  if (config?.treeSitter) {
    fingerprintGrammar(hash, `${config.treeSitter.wasmPackage}/${config.treeSitter.wasmFile}`);
    if (id === 'typescript' || id === 'vue') fingerprintGrammar(hash, `${config.treeSitter.wasmPackage}/tree-sitter-tsx.wasm`);
  }
  const blockLanguage = id === 'jenkinsfile' ? 'shell' : id;
  if (Object.hasOwn(BLOCK_GRAMMARS, blockLanguage)) {
    const specifier = BLOCK_GRAMMARS[blockLanguage];
    hash.update(specifier).update(readFileSync(require.resolve(specifier)));
  }
  const result = hash.digest('hex');
  languageVersions.set(id, result);
  return result;
}

async function registryFor(config) {
  const id = config?.id ?? 'unsupported';
  if (!registries.has(id)) {
    registries.set(id, (async () => {
      const registry = new PluginRegistry();
      if (config?.treeSitter) {
        const { TreeSitterPlugin } = await import('../../packages/core/dist/plugins/tree-sitter-plugin.js');
        const parser = new TreeSitterPlugin([config]);
        await parser.init();
        registry.register(parser);
      } else {
        const { registerAllParsers } = await import('../../packages/core/dist/plugins/parsers/index.js');
        await registerAllParsers(registry);
      }
      return registry;
    })());
  }
  return registries.get(id);
}

/** Shared by imports, batching and structure extraction. Failed results are never cached. */
export class AnalysisRuntime {
  constructor(projectRoot, { cacheDirectory = join(process.env.UA_ANALYSIS_CACHE_ROOT ?? join(resolveUaDir(projectRoot), 'cache'), 'analysis') } = {}) {
    this.cacheDirectory = cacheDirectory;
    this.stats = { hits: 0, misses: 0, parsed: 0 };
  }

  revision(file) {
    return parserVersion(languages.getForFile(file.path));
  }

  async prepare(files) {
    const configs = new Map(files.map((file) => {
      const config = languages.getForFile(file.path);
      return [config?.id ?? 'unsupported', config];
    }));
    await Promise.all([...configs.values()].map(registryFor));
  }

  async analyze(file, content, onFailure) {
    const config = languages.getForFile(file.path);
    const revision = parserVersion(config);
    const contentHash = digest(content);
    const category = file.fileCategory ?? 'code';
    const path = join(this.cacheDirectory, `${digest(file.path)}.json`);
    if (existsSync(path)) {
      const cached = JSON.parse(readFileSync(path, 'utf8'));
      if (cached.revision === revision && cached.contentHash === contentHash && cached.path === file.path && cached.category === category) {
        if (typeof cached.result !== 'string') throw new Error(`Invalid analysis cache payload for ${file.path}`);
        const result = deserialize(Buffer.from(cached.result, 'base64'));
        if (!isValidStructuralAnalysis(result?.analysis) ||
            !(result.callGraph === null || isValidCallGraph(result.callGraph)) ||
            result.structureOutcome !== 'succeeded' || !['succeeded', 'skipped'].includes(result.callGraphOutcome)) {
          throw new Error(`Invalid analysis cache entry for ${file.path}`);
        }
        this.stats.hits++;
        return result;
      }
    }
    this.stats.misses++;
    const registry = await registryFor(config);
    const result = analyzeFileWithOutcomes(registry, { ...file, fileCategory: category },
      typeof content === 'string' ? content : content.toString('utf8'), onFailure);
    if (result.structureOutcome === 'succeeded' && result.callGraphOutcome !== 'failed') {
      this.stats.parsed++;
      mkdirSync(this.cacheDirectory, { recursive: true });
      const temporary = `${path}.${randomUUID()}.pending`;
      writeFileSync(temporary, JSON.stringify({ revision, contentHash, path: file.path, category, result: serialize(result).toString('base64') }), { flag: 'wx', mode: 0o600 });
      renameSync(temporary, path);
    }
    return result;
  }
}
