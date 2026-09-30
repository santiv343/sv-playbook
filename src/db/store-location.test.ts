import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OS_PLATFORM } from '../platform.constants.js';
import { repoId, resolveStoreRoot } from './store-location.js';
import { openStore, commonRoot } from './store.js';
import { initTestRepo } from '../testkit.js';

test('repoId is deterministic for the same input', () => {
  assert.equal(repoId('C:/Users/santi/Desktop/projects/sv-playbook'), repoId('C:/Users/santi/Desktop/projects/sv-playbook'));
});

test('repoId differs for different repos', () => {
  assert.notEqual(repoId('C:/repo-a'), repoId('C:/repo-b'));
});

test('resolveStoreRoot on Windows uses LOCALAPPDATA', { skip: process.platform !== OS_PLATFORM.WINDOWS }, () => {
  const original = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = 'C:/Users/santi/AppData/Local';
  try {
    const result = resolveStoreRoot('C:/Users/santi/Desktop/projects/sv-playbook');
    assert.match(result, /AppData[\\/]Local[\\/]sv-playbook[\\/][0-9a-f]{16}$/);
  } finally {
    if (original === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = original;
  }
});

test('resolveStoreRoot on non-Windows uses XDG_DATA_HOME', { skip: process.platform === OS_PLATFORM.WINDOWS }, () => {
  const original = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = '/home/santi/.local/share';
  try {
    const result = resolveStoreRoot('/home/santi/projects/sv-playbook');
    assert.match(result, /\.local[\\/]share[\\/]sv-playbook[\\/][0-9a-f]{16}$/);
  } finally {
    if (original === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = original;
  }
});

test('openStore isolates two repo stores under test data and outside their repos', () => {
  const originalAppData = process.env.APPDATA;
  const testDataRoot = process.env.LOCALAPPDATA;
  const roots = [
    mkdtempSync(join(tmpdir(), 'svp-store-external-a-')),
    mkdtempSync(join(tmpdir(), 'svp-store-external-b-')),
  ];
  const stores = [];
  try {
    for (const root of roots) {
      initTestRepo(root);
      stores.push(openStore(root));
    }

    assert.equal(process.env.APPDATA, originalAppData);
    assert.ok(testDataRoot !== undefined, 'test runner should provide isolated LOCALAPPDATA');
    const [firstRoot, secondRoot] = roots;
    assert.ok(firstRoot);
    assert.ok(secondRoot);
    const [firstStore, secondStore] = stores;
    assert.ok(firstStore);
    assert.ok(secondStore);
    assert.equal(firstStore.dir, resolveStoreRoot(commonRoot(firstRoot)));
    assert.equal(secondStore.dir, resolveStoreRoot(commonRoot(secondRoot)));
    assert.notEqual(firstStore.dir, secondStore.dir);
    for (const store of stores) {
      assert.ok(store.dir.startsWith(testDataRoot), 'store should stay under isolated test data');
    }
    for (const root of roots) {
      assert.ok(!existsSync(join(root, '.svp', 'playbook.sqlite')), 'in-tree .svp/playbook.sqlite should not exist');
    }
  } finally {
    for (const store of stores) store.close();
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  }
});
