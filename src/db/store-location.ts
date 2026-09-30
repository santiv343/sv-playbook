import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { HASH_ENCODING, OS_PLATFORM, PATH_TOKEN } from '../platform.constants.js';
import { DIGEST_ALGORITHM, NODE_TEST_CONTEXT_ENV, TEST_STORE_DATA_ROOT_ENV, TEST_STORE_ISOLATION_ERROR } from './store.constants.js';

const APP_DIR_NAME = 'sv-playbook';
const REPO_ID_LENGTH = 16;

function canonicalizeRepoRoot(p: string): string {
  try {
    if (process.platform === OS_PLATFORM.WINDOWS && typeof realpathSync.native === 'function') {
      return realpathSync.native(p);
    }
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

// El hash de la raíz canonicalizada del repo es la identidad estable del
// store — dos checkouts distintos del mismo repo (o el mismo checkout
// referenciado por paths distintos) resuelven al mismo id, así que
// comparten el mismo store externo en vez de crear uno cada uno.
export function repoId(canonicalCommonRoot: string): string {
  return createHash(DIGEST_ALGORITHM.SHA256).update(canonicalCommonRoot).digest(HASH_ENCODING.HEX).slice(0, REPO_ID_LENGTH);
}

function pathIsWithin(path: string, root: string): boolean {
  const pathRelativeToRoot = relative(resolve(root), resolve(path));
  return pathRelativeToRoot !== ''
    && pathRelativeToRoot !== PATH_TOKEN.PARENT
    && !pathRelativeToRoot.startsWith(`${PATH_TOKEN.PARENT}${sep}`)
    && !isAbsolute(pathRelativeToRoot);
}

function storeDataBasePath(): string {
  if (process.platform === OS_PLATFORM.WINDOWS) {
    return process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
  }
  return process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share');
}

export function assertTestStoreRootIsIsolated(storeRoot: string): void {
  if (!process.env[NODE_TEST_CONTEXT_ENV]) return;
  const dataRoot = storeDataBasePath();
  if (!pathIsWithin(storeRoot, join(dataRoot, APP_DIR_NAME))) return;

  const testDataRoot = process.env[TEST_STORE_DATA_ROOT_ENV];
  const isolated = testDataRoot !== undefined
    && resolve(testDataRoot) === resolve(dataRoot)
    && pathIsWithin(tmpdir(), testDataRoot)
    && pathIsWithin(storeRoot, testDataRoot);
  if (!isolated) throw new Error(TEST_STORE_ISOLATION_ERROR);
}

// El store vive FUERA del árbol git (carpeta de datos de app del SO:
// %LOCALAPPDATA% en Windows, XDG_DATA_HOME/~/.local/share en Unix) desde
// que se movió tras un incidente real de pérdida de datos (ver
// docs/backlog.md IDEA-033) — antes vivía en .svp/ dentro del repo, y
// operaciones destructivas de git (clean, reset --hard) podían borrarlo
// junto con el resto del working tree.
export function resolveStoreRoot(canonicalCommonRoot: string): string {
  const id = repoId(canonicalizeRepoRoot(canonicalCommonRoot));
  return join(storeDataBasePath(), APP_DIR_NAME, id);
}
