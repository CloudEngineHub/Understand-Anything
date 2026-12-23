import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../understand-anything-plugin');
let directory;
let installedPlugin;
let coreRoot;
let script;
let viewerBuild;

function run(path, args = []) {
  return spawnSync(process.execPath, [path, ...args], { encoding: 'utf8', cwd: directory });
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'ua-core-build-'));
  installedPlugin = join(directory, 'plugin cache', 'understand-anything', '2.10.8');
  coreRoot = join(installedPlugin, 'packages/core');
  mkdirSync(coreRoot, { recursive: true });
  for (const path of ['src', 'dist', 'scripts', 'package.json', 'tsconfig.json']) {
    cpSync(join(pluginRoot, 'packages/core', path), join(coreRoot, path), { recursive: true });
  }
  cpSync(join(pluginRoot, 'scripts'), join(installedPlugin, 'scripts'), { recursive: true });
  symlinkSync(join(pluginRoot, 'packages/core/node_modules'), join(coreRoot, 'node_modules'), 'junction');
  script = join(installedPlugin, 'scripts/check-core-build.mjs');
  viewerBuild = join(installedPlugin, 'packages/viewer/build.mjs');
  mkdirSync(dirname(viewerBuild), { recursive: true });
  cpSync(join(pluginRoot, 'packages/viewer/build.mjs'), viewerBuild);
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe.sequential('compiled core preflight', () => {
  it.each(['--unknown', 'unexpected'])('rejects viewer build argument %s before building', argument => {
    const result = run(viewerBuild, [argument]);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(argument);
    expect(existsSync(join(installedPlugin, 'packages/dashboard/dist'))).toBe(false);
  });

  it('loads the installed core without a workspace package alias or another compilation', () => {
    expect(existsSync(join(installedPlugin, 'node_modules/@understand-anything/core'))).toBe(false);
    const outputPath = join(coreRoot, 'dist/index.js');
    const before = statSync(outputPath);
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = run(script);
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Plugin core build is current.');
    }
    expect(statSync(outputPath).mtimeMs).toBe(before.mtimeMs);
  });

  it('rejects unstamped installed output before analysis and gives the installed rebuild path', () => {
    const path = join(coreRoot, 'dist/core-build.json');
    const stamp = readFileSync(path);
    rmSync(path);
    const result = run(script);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('build stamp or compiled entry point is missing');
    expect(result.stderr).toContain(`corepack pnpm --dir ${JSON.stringify(coreRoot)} build`);
    const viewer = run(viewerBuild, ['--reuse-core']);
    expect(viewer.status).not.toBe(0);
    expect(viewer.stderr).toContain('build stamp or compiled entry point is missing');
    expect(existsSync(join(installedPlugin, 'packages/dashboard/dist'))).toBe(false);
    writeFileSync(path, stamp);
  });

  it('detects stale implementation even with unchanged source timestamps and existing strict APIs', () => {
    const source = join(coreRoot, 'src/index.ts');
    const compiled = join(coreRoot, 'dist/index.js');
    const oldOutput = readFileSync(compiled);
    const before = statSync(source);
    writeFileSync(source, `${readFileSync(source, 'utf8')}\nexport const buildFixtureRevision = 704;\n`);
    utimesSync(source, before.atime, before.mtime);
    const stale = run(script);
    expect(stale.status).not.toBe(0);
    expect(stale.stderr).toContain('sources have changed since compilation');
    const viewerStale = run(viewerBuild, ['--reuse-core']);
    expect(viewerStale.status).not.toBe(0);
    expect(viewerStale.stderr).toContain('sources have changed since compilation');
    expect(existsSync(join(installedPlugin, 'packages/dashboard/dist'))).toBe(false);
    const build = run(join(coreRoot, 'scripts/build.mjs'));
    expect(build.stderr).toBe('');
    expect(build.status, build.stdout).toBe(0);
    expect(readFileSync(compiled, 'utf8')).toContain('buildFixtureRevision = 704');
    expect(run(script).status).toBe(0);
    const currentOutput = readFileSync(compiled);
    writeFileSync(compiled, oldOutput);
    const mixed = run(script);
    expect(mixed.status).not.toBe(0);
    expect(mixed.stderr).toContain('compiled output does not match its build');
    const viewerMixed = run(viewerBuild, ['--reuse-core']);
    expect(viewerMixed.status).not.toBe(0);
    expect(viewerMixed.stderr).toContain('compiled output does not match its build');
    expect(existsSync(join(installedPlugin, 'packages/dashboard/dist'))).toBe(false);
    writeFileSync(compiled, currentOutput);
    expect(run(script).status).toBe(0);
  }, 60000);

  it('invalidates the stamp before a failed compilation', () => {
    const source = join(coreRoot, 'src/index.ts');
    writeFileSync(source, `${readFileSync(source, 'utf8')}\nconst invalidBuild: number = 'invalid';\n`);
    const build = run(join(coreRoot, 'scripts/build.mjs'));
    expect(build.status).not.toBe(0);
    expect(build.stdout).toContain('not assignable to type');
    expect(existsSync(join(coreRoot, 'dist/core-build.json'))).toBe(false);
    expect(run(script).stderr).toContain('build stamp or compiled entry point is missing');
  }, 60000);
});
