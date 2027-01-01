# Local integration / E2E tests

These tests are opt-in. The local harness refuses non-local URLs; the separate hosted-dev smoke
harness is also gated and refuses non-dev/non-HTTPS URLs. Neither uses a service-role/secret key:
API handlers and direct table calls use a publishable key plus synthetic user JWTs.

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
# API + security/recovery integration (backup drill skipped)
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

## Hosted-development smoke (publishable key + synthetic JWT only)

After the hardening migration is applied to hosted **`peeacc-dev`** (and preflight counts are
zero), create **two fresh synthetic confirmed users** in the hosted dev dashboard for each smoke
run (Authentication → Users → Add user, synthetic emails, auto-confirm, synthetic passwords). The
smoke bootstraps a one-time identity for user 1, so users that already have identity rows cannot be
reused.

```bash
cd /home/dre/Documents/fin-trac
export ITEM4_HOSTED_PROJECT_REF="<peeacc-dev-project-ref>"
export SUPABASE_URL="https://${ITEM4_HOSTED_PROJECT_REF}.supabase.co"
export SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
export ITEM4_HOSTED_EMAIL="<fresh synthetic confirmed user 1 email>"
export ITEM4_HOSTED_EMAIL_2="<fresh synthetic confirmed user 2 email>"
printf "Synthetic user 1 password: "
read -rs ITEM4_HOSTED_PASSWORD
echo
printf "Synthetic user 2 password: "
read -rs ITEM4_HOSTED_PASSWORD_2
echo
export ITEM4_HOSTED_PASSWORD ITEM4_HOSTED_PASSWORD_2

ITEM4_HOSTED_DEV=1 npx vitest run tests/item4/hosted-smoke.test.ts

unset ITEM4_HOSTED_PASSWORD ITEM4_HOSTED_PASSWORD_2 ITEM4_HOSTED_EMAIL ITEM4_HOSTED_EMAIL_2 \
  SUPABASE_URL SUPABASE_PUBLISHABLE_KEY ITEM4_HOSTED_PROJECT_REF ITEM4_HOSTED_DEV
```

The smoke invokes the repo's native API handlers in Node against the hosted dev Supabase URL
(real hosted Auth, PostgREST, RLS, and RPCs; no Vercel deployment needed, no `psql`, no share DB
fixtures). It creates synthetic identity/device/workspace/account/key/record rows in hosted dev;
no cleanup endpoint exists, so delete synthetic rows/users via the dashboard if desired. It
refuses non-HTTPS URLs, hosts other than `https://<ITEM4_HOSTED_PROJECT_REF>.supabase.co`, and
non-`sb_publishable_` keys. Never point it at production. Without `ITEM4_HOSTED_DEV=1` it is
skipped in normal and local integration runs.

## Coverage

- `hosted-smoke.test.ts`: opt-in hosted-dev smoke via local API handlers against hosted dev Auth/
  PostgREST/RLS/RPCs (health, identity bootstrap/restore/rewrap, device register/revoke,
  workspace/account bootstrap, encrypted record append/replay/conflict, concurrent duplicate and
  distinct writes with ordered cursors, multi-page pagination, fresh-session/new-device recovery by
  password and recovery key, second-user cross-user API/direct-RLS denial, direct RLS denial).
- `hosted-config.test.ts`: unit tests for the hosted smoke env/URL/key safety guards.
- `phase4-identity.test.ts`: identity bootstrap/rewrap, fresh store restore by password and
  recovery key, bootstrap metadata, device registration/revocation semantics (metadata/
  session-adjacent limitation).
- `phase5-workspaces-records.test.ts`: workspace/account/key bootstrap, record append/replay/
  conflict, pagination (including public limit 100 with internal 101 probe), read-only account
  share and revocation, concurrency and cursor ordering.
- `phase6-security-recovery.test.ts`: two-user isolation, account-share read-only/revocation,
  fresh-device password/recovery restore, rewrap, device revoke rejection, no persisted plaintext
  key material.
- `backup-drill.test.ts`: local logical dump of synthetic Auth users + backend tables, local reset
  with migrations, restore, fresh-client recovery-key decrypt with unchanged ciphertext/cursors.
