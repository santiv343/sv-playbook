import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEST_STORE_DATA_ROOT_ENV } from '../dist/db/store.constants.js';

const testDataRoot = mkdtempSync(join(tmpdir(), 'svp-test-data-'));
const testScratchRoot = join(testDataRoot, 'tmp');
mkdirSync(testScratchRoot);
const testEnv = {
  ...process.env,
  LOCALAPPDATA: testDataRoot,
  XDG_DATA_HOME: testDataRoot,
  TEMP: testScratchRoot,
  TMP: testScratchRoot,
  TMPDIR: testScratchRoot,
  [TEST_STORE_DATA_ROOT_ENV]: testDataRoot,
};
delete testEnv.NODE_TEST_CONTEXT;
let child;
let receivedSignal;
let forceKillTimer;

function stopChild(signal) {
  receivedSignal = signal;
  if (child === undefined) return;
  child.kill(signal);
  forceKillTimer ??= setTimeout(() => child.kill('SIGKILL'), 3000);
  forceKillTimer.unref();
}

const onSigint = () => stopChild('SIGINT');
const onSigterm = () => stopChild('SIGTERM');

try {
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  const exitCode = await new Promise((resolve) => {
    child = spawn(process.execPath, process.argv.slice(2), {
      cwd: process.cwd(),
      env: testEnv,
      stdio: 'inherit',
    });
    if (receivedSignal !== undefined) stopChild(receivedSignal);
    child.once('error', () => resolve(1));
    child.once('close', (code) => resolve(code ?? 1));
  });
  process.exitCode = receivedSignal === undefined ? exitCode : 1;
} finally {
  process.off('SIGINT', onSigint);
  process.off('SIGTERM', onSigterm);
  if (forceKillTimer !== undefined) clearTimeout(forceKillTimer);
  if (child !== undefined && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  rmSync(testDataRoot, { recursive: true, force: true });
}
