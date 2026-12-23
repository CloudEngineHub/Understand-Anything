import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createVitest } from 'vitest/node';
import { IntegrationSequencer } from '../integration-sequencer.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
let context;
let sequencer;
let specifications;

const moduleIds = files => files.map(file => file.moduleId).sort();

async function partition(files, count) {
  const shards = [];
  for (let index = 1; index <= count; index++) {
    context.config.shard = { index, count };
    shards.push(await sequencer.shard(files));
  }
  return shards;
}

beforeAll(async () => {
  context = await createVitest('test', {
    config: false,
    root,
    watch: false,
    include: ['tests/**/*.test.mjs'],
  }, { cacheDir: join(root, '.private', 'validation', 'sequencer-cache') });
  sequencer = new IntegrationSequencer(context);
  specifications = await context.globTestSpecifications();
});

afterAll(async () => {
  await context?.close();
});

describe('integration test scheduling', () => {
  it('assigns every discovered file once while balancing the recorded costs', async () => {
    expect(specifications.length).toBeGreaterThan(3);
    const original = [...specifications];
    const shards = await partition(specifications, 3);
    const assigned = shards.flat();
    expect(moduleIds(assigned)).toEqual(moduleIds(specifications));
    expect(new Set(assigned).size).toBe(specifications.length);
    expect(specifications).toEqual(original);
    const costs = shards.map(files => files.reduce((total, file) => total + sequencer.cost(file), 0));
    expect(Math.max(...costs) - Math.min(...costs)).toBeLessThanOrEqual(1);
  });

  it('keeps shard membership stable across repeated calls and input permutations', async () => {
    const expected = (await partition(specifications, 3)).map(moduleIds);
    const reversed = [...specifications].reverse();
    const rotated = [...specifications.slice(7), ...specifications.slice(0, 7)];
    for (const files of [specifications, reversed, rotated]) {
      expect((await partition(files, 3)).map(moduleIds)).toEqual(expected);
    }
  });

  it('partitions the actual filename-filtered subset without adding unrelated files', async () => {
    const filtered = await context.globTestSpecifications(['test_import_']);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.length).toBeLessThan(specifications.length);
    expect(moduleIds((await partition(filtered, 3)).flat())).toEqual(moduleIds(filtered));
  });

  it('retains all files in a single shard and supports more shards than files', async () => {
    expect(moduleIds((await partition(specifications, 1))[0])).toEqual(moduleIds(specifications));
    const filtered = await context.globTestSpecifications(['test_import_']);
    const shards = await partition(filtered, filtered.length + 2);
    expect(moduleIds(shards.flat())).toEqual(moduleIds(filtered));
    expect(shards.filter(files => files.length === 0)).toHaveLength(2);
    expect(shards.every(files => files.length <= 1)).toBe(true);
    expect(await partition([], 3)).toEqual([[], [], []]);
  });

  it('runs measured expensive suites first and gives unmeasured files a positive cost', async () => {
    const sorted = await sequencer.sort([...specifications].reverse());
    expect(moduleIds(sorted)).toEqual(moduleIds(specifications));
    expect(sequencer.cost(sorted[0])).toBeGreaterThan(sequencer.cost(sorted.at(-1)));
    for (const [index, file] of sorted.entries()) {
      expect(sequencer.cost(file)).toBeGreaterThan(0);
      if (index > 0) expect(sequencer.cost(file)).toBeLessThanOrEqual(sequencer.cost(sorted[index - 1]));
    }
    const current = specifications.find(file => normalize(file.moduleId) === normalize(fileURLToPath(import.meta.url)));
    expect(current).toBeDefined();
    expect(sequencer.cost(current)).toBe(1);
  });
});
