# PKG-403 — Verified backup and offline restore

**Type:** AFK

**Blocked by:** PKG-309

**Coverage source:** `REQ-030=AC1..AC6`
**Outcome:** Postgres backup sólo se considera sano después de upload,
verification y restore rehearsal.

## What to build

- Job/effect `postgres-backup-v1`.
- `pg_dump --format=custom`.
- AES-256-GCM client-side; key/key-id desde secret refs.
- S3-compatible upload con effect key.
- Manifest schema: app/schema version, timestamp, cipher params, plaintext/
  ciphertext digests, object identity; sin secret.
- Read-after-write verifica object/digest.
- Schedule configurable mínimo + manual human-required trigger.
- Offline restore executable: backend detenido, download/decrypt, temp DB,
  migrations/constraints/smoke checks, swap sólo con explicit confirmation.
- Automated rehearsal contra disposable Postgres/MinIO.

No tabla backups, PITR/WAL archive o live restore endpoint.

## Write scope

- `apps/backend/src/modules/operations/backup/`;
- `packages/contracts/src/operations/backup/`;
- `scripts/restore.mjs`;
- Compose MinIO/test profile;
- backup/restore tests.

## Acceptance criteria

- `PKG-403-AC1`: upload sin read-back no completa job.
- `PKG-403-AC2`: wrong key/digest/object falla sin tocar live DB.
- `PKG-403-AC3`: retry no duplica/corrompe manifest identity.
- `PKG-403-AC4`: rehearsal restaura y pasa schema/smoke.
- `PKG-403-AC5`: restore exige backend stopped y rollback artifact.
- `PKG-403-AC6`: logs/events no contienen key/plain data.

## Stop conditions

- Requiere endpoint restore en backend vivo.
- S3 provider no ofrece read-after-write evidence.
- Se propone declarar backup sin rehearsal.

## Completion receipt additions

Manifest ejemplo redacted, remote object/digest y rehearsal output.
