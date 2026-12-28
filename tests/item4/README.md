# Item 4 local integration / E2E tests

These tests are opt-in and **local-Supabase only**. The harness refuses non-local URLs and never
uses a service-role/secret key; API handlers and direct table calls use the local publishable key
plus synthetic user JWTs.

## Prerequisites

- Docker running for the local Supabase stack.
- PostgreSQL client tools `psql` and `pg_dump` installed and on `PATH` (share/revocation fixtures
  and the backup drill invoke them directly).

```bash
npx supabase start
npx supabase db reset
export SUPABASE_URL="$(npx supabase status -o env | sed -n 's/^API_URL=//p' | tr -d '"')"
export SUPABASE_PUBLISHABLE_KEY="$(npx supabase status -o env | sed -n 's/^PUBLISHABLE_KEY=//p' | tr -d '"')"
```

All fixtures are synthetic users/records created with unique IDs/emails. Tests create share
fixtures and revoke membership/share via the local Postgres connection (`psql` to
`127.0.0.1:54322`), never via a service key.

## Commands

```bash
# Phase 4/5/6 API + security/recovery integration (backup drill skipped)
ITEM4_LOCAL_SUPABASE=1 npx vitest run tests/item4

# Destructive local backup/restore drill (dumps and resets only local synthetic DB)
ITEM4_LOCAL_SUPABASE=1 ITEM4_BACKUP_DRILL=1 npx vitest run tests/item4/backup-drill.test.ts
```

**Do not run the backup drill concurrently with other integration files/tests.** It resets the
local database between dump and restore, which would disrupt other local integration workers;
run it separately/sequentially against a fresh local stack.

Without `ITEM4_LOCAL_SUPABASE=1`, these files are skipped so the normal unit suite stays offline
and green. The backup drill writes its dump to a temporary directory outside the repo and removes
it afterward.

## Coverage

- `phase4-identity.test.ts`: identity bootstrap/rewrap, fresh store restore by password and
  recovery key, bootstrap metadata, device registration/revocation semantics (metadata/
  session-adjacent limitation).
- `phase5-workspaces-records.test.ts`: workspace/account/key bootstrap, record append/replay/
  conflict, pagination (including public limit 100 with internal 101 probe), read-only account
  share and revocation, concurrency and cursor ordering.
- `phase6-security-recovery.test.ts`: two-user isolation, account-share read-only/revocation,
  fresh-device password/recovery restore, rewrap, device revoke rejection, no persisted plaintext
  key material.
- `backup-drill.test.ts`: local logical dump of synthetic Auth users + Item 4 tables, local reset
  with migrations, restore, fresh-client recovery-key decrypt with unchanged ciphertext/cursors.
