import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach } from 'vitest';

function createFixtureStorage(prefix) {
  const templates = new Map();
  const templateRoots = [];
  const roots = [];

  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  afterAll(() => {
    for (const root of templateRoots) rmSync(root, { recursive: true, force: true });
  });

  return {
    templates,
    createTemplateRoot() {
      const root = mkdtempSync(join(tmpdir(), `${prefix}template-`));
      templateRoots.push(root);
      return root;
    },
    copy(template) {
      const root = mkdtempSync(join(tmpdir(), prefix));
      roots.push(root);
      cpSync(template.root, root, { recursive: true });
      return { ...structuredClone(template.metadata), root };
    },
  };
}

export function createProjectFixture(prefix, build) {
  const storage = createFixtureStorage(prefix);
  return (input) => {
    const key = JSON.stringify(input);
    if (!storage.templates.has(key)) {
      const root = storage.createTemplateRoot();
      storage.templates.set(key, { root, metadata: build(root, input) });
    }
    return storage.copy(storage.templates.get(key));
  };
}

export function createAsyncProjectFixture(prefix, build) {
  const storage = createFixtureStorage(prefix);
  return async (input) => {
    const key = JSON.stringify(input);
    if (!storage.templates.has(key)) {
      const root = storage.createTemplateRoot();
      storage.templates.set(key, build(root, input).then(metadata => ({ root, metadata })));
    }
    return storage.copy(await storage.templates.get(key));
  };
}
