import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { TEST_STORE_DATA_ROOT_ENV, TEST_STORE_ISOLATION_ERROR } from './db/store.constants.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const testRunnerPath = join(repoRoot, 'scripts', 'run-tests.mjs');
const storeLocationTestPath = join(repoRoot, 'dist', 'db', 'store-location.test.js');
const storeMigrationRelocateTestPath = join(repoRoot, 'dist', 'db', 'store-migration-relocate.test.js');
const cliPath = join(repoRoot, 'bin', 'sv-playbook.js');
const testkitUrl = pathToFileURL(join(repoRoot, 'dist', 'testkit.js')).href;
const HOST_SENTINEL_NAME = 'host-appdata-sentinel.txt';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function runnerFixtureSource(reportPath: string, shouldFail: boolean): string {
  return [
    "import assert from 'node:assert/strict';",
    "import { spawnSync } from 'node:child_process';",
    "import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';",
    "import { tmpdir } from 'node:os';",
    "import { join } from 'node:path';",
    "import { test } from 'node:test';",
    `import { initTestRepo } from ${JSON.stringify(testkitUrl)};`,
    `const testDataRoot = process.env[${JSON.stringify(TEST_STORE_DATA_ROOT_ENV)}];`,
    "test('runs a child CLI and records scoped scratch paths', () => {",
    "  assert.ok(testDataRoot);",
    "  const cliRepo = mkdtempSync(join(tmpdir(), 'svp-runner-cli-repo-'));",
    "  initTestRepo(cliRepo);",
    `  const cliResult = spawnSync(process.execPath, [${JSON.stringify(cliPath)}, 'status'], { cwd: cliRepo, env: process.env, encoding: 'utf8' });`,
    "  assert.equal(cliResult.status, 0, `${cliResult.stdout}\\n${cliResult.stderr}`);",
    "  const storeIds = readdirSync(join(testDataRoot, 'sv-playbook'));",
    "  assert.equal(storeIds.length, 1);",
    "  const databasePath = join(testDataRoot, 'sv-playbook', storeIds[0], 'playbook.sqlite');",
    "  assert.ok(existsSync(databasePath));",
    "  const fixturePath = mkdtempSync(join(tmpdir(), 'svp-runner-owned-fixture-'));",
    "  writeFileSync(join(fixturePath, 'fixture.txt'), 'temporary test fixture');",
    `  writeFileSync(${JSON.stringify(reportPath)}, JSON.stringify({ testDataRoot, localAppData: process.env.LOCALAPPDATA, appData: process.env.APPDATA, tempRoot: tmpdir(), fixturePath, databasePath }));`,
    ...(shouldFail ? ["  assert.fail('intentional failure to exercise runner cleanup');"] : []),
    '});',
  ].join('\n');
}

function readEnvironmentReport(reportPath: string, commandOutput: string): Record<string, unknown> {
  assert.ok(existsSync(reportPath), `runner fixture did not write its report; child output:\n${commandOutput}`);
  const report: unknown = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.ok(isRecord(report));
  return report;
}

function runRunnerFixture(scratchRoot: string, name: string, shouldFail: boolean) {
  const reportPath = join(scratchRoot, `${name}.json`);
  const fixturePath = join(scratchRoot, `${name}.test.mjs`);
  const hostLocalAppData = join(scratchRoot, `${name}-host-local`);
  const hostAppData = join(scratchRoot, `${name}-host-app`);
  mkdirSync(hostLocalAppData);
  mkdirSync(hostAppData);
  writeFileSync(join(hostAppData, HOST_SENTINEL_NAME), 'keep');
  writeFileSync(fixturePath, runnerFixtureSource(reportPath, shouldFail), 'utf8');

  const runnerEnv: NodeJS.ProcessEnv = {
    ...process.env,
    LOCALAPPDATA: hostLocalAppData,
    XDG_DATA_HOME: hostLocalAppData,
    APPDATA: hostAppData,
  };
  Reflect.deleteProperty(runnerEnv, 'NODE_TEST_CONTEXT');
  const result = spawnSync(process.execPath, [testRunnerPath, '--test', fixturePath], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: runnerEnv,
  });
  return { result, report: readEnvironmentReport(reportPath, `${result.stdout}\n${result.stderr}`), hostLocalAppData, hostAppData };
}

function assertRunnerArtifactsWereRemoved(report: Record<string, unknown>, hostLocalAppData: string, hostAppData: string): void {
  assert.ok(typeof report.testDataRoot === 'string');
  assert.ok(typeof report.localAppData === 'string');
  assert.ok(typeof report.tempRoot === 'string');
  assert.ok(typeof report.fixturePath === 'string');
  assert.ok(typeof report.databasePath === 'string');
  assert.equal(report.localAppData, report.testDataRoot);
  assert.ok(report.tempRoot.startsWith(join(report.testDataRoot, 'tmp')));
  assert.ok(report.fixturePath.startsWith(join(report.testDataRoot, 'tmp')));
  assert.ok(report.databasePath.startsWith(join(report.testDataRoot, 'sv-playbook')));
  assert.ok(!existsSync(report.testDataRoot), 'the per-run root should be removed');
  assert.ok(!existsSync(report.tempRoot), 'the per-run TEMP/TMP/TMPDIR root should be removed');
  assert.ok(!existsSync(report.fixturePath), 'the Node tmpdir fixture should be removed with the run root');
  assert.ok(!existsSync(report.databasePath), 'the child CLI store should be removed with the run root');
  assert.ok(!existsSync(join(hostLocalAppData, 'sv-playbook')), 'the host store root should remain untouched');
  assert.deepEqual(readdirSync(hostAppData), [HOST_SENTINEL_NAME], 'APPDATA should retain only its original sentinel');
  assert.equal(readFileSync(join(hostAppData, HOST_SENTINEL_NAME), 'utf8'), 'keep');
}

test('isolated test runner contains child CLI stores and temporary fixtures after success', () => {
  const scratchRoot = mkdtempSync(join(tmpdir(), 'svp-runner-success-'));
  const parentLocalAppData = process.env.LOCALAPPDATA;
  const parentAppData = process.env.APPDATA;
  try {
    const { result, report, hostLocalAppData, hostAppData } = runRunnerFixture(scratchRoot, 'success', false);
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(report.testDataRoot, hostLocalAppData);
    assert.equal(report.appData, hostAppData);
    assertRunnerArtifactsWereRemoved(report, hostLocalAppData, hostAppData);
    assert.equal(process.env.LOCALAPPDATA, parentLocalAppData);
    assert.equal(process.env.APPDATA, parentAppData);
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true });
  }
});

test('isolated test runner removes child CLI stores and temporary fixtures after failure', () => {
  const scratchRoot = mkdtempSync(join(tmpdir(), 'svp-runner-failure-'));
  const parentLocalAppData = process.env.LOCALAPPDATA;
  const parentAppData = process.env.APPDATA;
  try {
    const { result, report, hostLocalAppData, hostAppData } = runRunnerFixture(scratchRoot, 'failure', true);
    assert.equal(result.status, 1, result.stderr);
    assert.notEqual(report.testDataRoot, hostLocalAppData);
    assert.equal(report.appData, hostAppData);
    assertRunnerArtifactsWereRemoved(report, hostLocalAppData, hostAppData);
    assert.equal(process.env.LOCALAPPDATA, parentLocalAppData);
    assert.equal(process.env.APPDATA, parentAppData);
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true });
  }
});

test('direct node --test refuses an external store write without the isolated runner marker', () => {
  const scratchRoot = mkdtempSync(join(tmpdir(), 'svp-direct-test-'));
  const hostLocalAppData = join(scratchRoot, 'host-local');
  const hostAppData = join(scratchRoot, 'host-app');
  const directTestTmp = join(scratchRoot, 'tmp');
  mkdirSync(hostLocalAppData);
  mkdirSync(hostAppData);
  mkdirSync(directTestTmp);
  writeFileSync(join(hostAppData, HOST_SENTINEL_NAME), 'keep');
  try {
    const testEnv: NodeJS.ProcessEnv = {
      ...process.env,
      LOCALAPPDATA: hostLocalAppData,
      XDG_DATA_HOME: hostLocalAppData,
      APPDATA: hostAppData,
      TEMP: directTestTmp,
      TMP: directTestTmp,
      TMPDIR: directTestTmp,
    };
    Reflect.deleteProperty(testEnv, 'NODE_TEST_CONTEXT');
    Reflect.deleteProperty(testEnv, TEST_STORE_DATA_ROOT_ENV);
    const result = spawnSync(process.execPath, ['--test', storeLocationTestPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: testEnv,
    });

    assert.equal(result.status, 1);
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(TEST_STORE_ISOLATION_ERROR));
    assert.ok(!existsSync(join(hostLocalAppData, 'sv-playbook')), 'direct node --test must fail before creating the persistent store directory');
    assert.deepEqual(readdirSync(hostAppData), [HOST_SENTINEL_NAME]);

    const migrationResult = spawnSync(process.execPath, ['--test', storeMigrationRelocateTestPath], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: testEnv,
    });
    assert.equal(migrationResult.status, 0, migrationResult.stderr);
    assert.ok(!existsSync(join(hostLocalAppData, 'sv-playbook')), 'direct migration tests must keep their fixture store under owned tmpdir');
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true });
  }
});
