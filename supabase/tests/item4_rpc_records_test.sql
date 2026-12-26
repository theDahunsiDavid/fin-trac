begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, auth;

grant usage on schema extensions to anon, authenticated;

create schema if not exists tests;
grant usage on schema tests to anon, authenticated;

create or replace function tests.act_as(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create or replace function tests.act_as_unauthenticated() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  execute 'set local role authenticated';
end $$;

create or replace function tests.identity_public_key() returns text
language sql immutable as $$ select repeat('A', 87); $$;

create or replace function tests.nonce() returns text
language sql immutable as $$ select repeat('A', 16); $$;

create or replace function tests.ciphertext() returns text
language sql immutable as $$ select 'AAAA'; $$;

create or replace function tests.auth_tag() returns text
language sql immutable as $$ select repeat('A', 22); $$;

create or replace function tests.password_wrap(p_key_version int default 1) returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'wrapVersion', 1,
    'algorithmId', 'AES-256-GCM',
    'keyVersion', p_key_version,
    'kdf', jsonb_build_object(
      'name', 'PBKDF2',
      'hash', 'SHA-256',
      'iterations', 100000,
      'salt', repeat('A', 22)
    ),
    'nonce', repeat('A', 16),
    'ciphertext', 'AAAA',
    'authTag', repeat('A', 22)
  );
$$;

create or replace function tests.recovery_wrap(p_key_version int default 1) returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'wrapVersion', 1,
    'algorithmId', 'AES-256-GCM',
    'keyVersion', p_key_version,
    'nonce', repeat('A', 16),
    'ciphertext', 'AAAA',
    'authTag', repeat('A', 22)
  );
$$;

create or replace function tests.data_key_wrap() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'wrapVersion', 1,
    'algorithmId', 'ECDH-P256+HKDF-SHA256+AES-256-GCM',
    'ephemeralPublicKey', repeat('A', 87),
    'salt', repeat('A', 22),
    'nonce', repeat('A', 16),
    'ciphertext', 'AAAA',
    'authTag', repeat('A', 22)
  );
$$;

create or replace function tests.key_bundle(p_data_key_id text, p_key_version int default 1) returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'dataKeyId', p_data_key_id,
    'keyVersion', p_key_version,
    'wrap', tests.data_key_wrap()
  );
$$;

grant execute on all functions in schema tests to anon, authenticated;

select * from no_plan();

-- ---------------------------------------------------------------------------
-- Synthetic users and fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at, email_confirmed_at)
values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@example.test', now(), now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@example.test', now(), now(), now());

select tests.act_as('11111111-1111-1111-1111-111111111111');
select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-a');
select public.bootstrap_workspace('ws-a', 'acct-a', tests.key_bundle('key-ws-a'), tests.key_bundle('key-acct-a'), 'dev-a');
select public.bootstrap_workspace('ws-a2', null, tests.key_bundle('key-ws-a2'), null, 'dev-a');

reset role;
select tests.act_as('22222222-2222-2222-2222-222222222222');
select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-b');
select public.bootstrap_workspace('ws-b', 'acct-b', tests.key_bundle('key-ws-b'), tests.key_bundle('key-acct-b'), 'dev-b');

-- ---------------------------------------------------------------------------
-- Append input validation, route/kind checks, and authorization
-- ---------------------------------------------------------------------------

reset role;
select tests.act_as('11111111-1111-1111-1111-111111111111');

select throws_ok(
  $q$select * from public.append_encrypted_record(2, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'unsupported envelope version rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 0, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'non-positive schema version rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 2, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'schema version other than 1 rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'bogus', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'unknown record kind rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'receipt-allocation', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'record kind outside Item 4 allowed set rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', '', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'empty record id rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', repeat('r', 129), 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'record id bounded to 128 chars'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'other', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'invalid key scope rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', '', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'empty scope id rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-128-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'unsupported algorithm rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 0, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'non-positive key version rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, 'AAAA', tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'nonce must be 12 bytes'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), '', tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'empty ciphertext rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), 'AA+A', tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'non-base64url ciphertext rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), 'AAB', tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'append rejects non-canonical ciphertext base64url pad bits'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), 'AAAA', 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'auth tag must be 16 bytes'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), repeat('B', 22), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'append rejects non-canonical auth tag pad bits'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), '', 1, 'dev-a')$q$,
  '22023', null, 'empty mutation id rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), repeat('m', 129), 1, 'dev-a')$q$,
  '22023', null, 'mutation id bounded to 128 chars'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 0, 'dev-a')$q$,
  '22023', null, 'non-positive local revision rejected'
);

-- device checks
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, '')$q$,
  '42501', null, 'append rejects empty device id'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'nope')$q$,
  '42501', null, 'append rejects unknown device id'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-b')$q$,
  '42501', null, 'append rejects another user device id'
);

-- scope/kind mismatches
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'workspace scope rejects ledger-entry kind'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'financial-account', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'workspace scope rejects financial-account kind'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'account scope rejects workspace kind'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-x', 'account', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  'P0002', null, 'workspace id used as account scope is not found'
);

-- scope authorization
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', '   ', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'blank record id rejected'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-nope', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  'P0002', null, 'append to nonexistent workspace not found'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-x', 'account', 'acct-nope', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  'P0002', null, 'append to nonexistent account not found'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  'P0002', null, 'append to another user workspace not found'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-x', 'account', 'acct-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  'P0002', null, 'append to another user account not found'
);

-- key version existence / route / status checks
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 2, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'append rejects missing workspace key version'
);

reset role;
insert into public.data_keys (id, scope, workspace_id, account_id, key_version, status, created_by)
values
  ('key-ws-a-v2', 'workspace', 'ws-a', null, 2, 'retired', '11111111-1111-1111-1111-111111111111'),
  ('key-acct-a-v9', 'account', null, 'acct-a', 9, 'active', '11111111-1111-1111-1111-111111111111');
select tests.act_as('11111111-1111-1111-1111-111111111111');
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 2, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'append rejects retired workspace key version'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 9, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '22023', null, 'workspace append cannot use an account-route key version'
);

select is((select count(*)::int from public.encrypted_records), 0, 'all rejected appends leave zero records');
reset role;
select is(
  (select count(*)::int from public.sync_cursors
   where scope_id in ('ws-a', 'ws-a2', 'acct-a', 'ws-b', 'acct-b') and last_cursor = 0),
  5,
  'all rejected appends leave every cursor unchanged at 0'
);

-- Unauthenticated append/list
reset role;
select tests.act_as_unauthenticated();
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-a')$q$,
  '28000', null, 'unauthenticated append rejected'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, 50)$q$,
  '28000', null, 'unauthenticated list rejected'
);

-- ---------------------------------------------------------------------------
-- Valid appends, idempotency, conflicts, and per-scope cursors
-- ---------------------------------------------------------------------------

reset role;
select tests.act_as('11111111-1111-1111-1111-111111111111');

select is(
  (select format('%s|%s|%s|%s', record_id, server_revision, server_cursor, replayed::text)
   from public.append_encrypted_record(1, 1, 'workspace', 'rec-w1', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w1', 1, 'dev-a')),
  'rec-w1|1|1|false',
  'first workspace append allocates workspace cursor 1'
);
select is(
  (select format('%s|%s|%s|%s', record_id, server_revision, server_cursor, replayed::text)
   from public.append_encrypted_record(1, 1, 'workspace', 'rec-w1', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w1', 1, 'dev-a')),
  'rec-w1|1|1|true',
  'identical mutation replay returns the original ack'
);
select is(
  (select count(*)::int from public.encrypted_records where record_id = 'rec-w1'),
  1,
  'identical replay inserts one row'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-a'),
  1::bigint,
  'identical replay does not allocate another cursor'
);

select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-w1', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), 'AAAB', tests.auth_tag(), 'mut-w1', 1, 'dev-a')$q$,
  '23505', null, 'reused mutation id with changed ciphertext conflicts'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-w1', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w1', 2, 'dev-a')$q$,
  '23505', null, 'reused mutation id with changed local revision conflicts'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-w1-alt', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w1', 1, 'dev-a')$q$,
  '23505', null, 'reused mutation id with changed record id conflicts'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-w1', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w1', 1, 'dev-a')$q$,
  '23505', null, 'reused mutation id in another scope conflicts'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'account' and scope_id = 'acct-a'),
  0::bigint,
  'cross-scope mutation conflict did not allocate account cursor'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-w1', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w1b', 1, 'dev-a')$q$,
  '23505', null, 'reused record id with a new mutation conflicts'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-w1', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-a-global', 1, 'dev-a')$q$,
  '23505', null, 'record id is globally unique across scopes'
);
select is((select mutation_id from public.encrypted_records where record_id = 'rec-w1'), 'mut-w1', 'conflicts do not alter stored record');

select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'workspace', 'rec-w2', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w2', 1, 'dev-a')),
  '2',
  'second workspace append gets cursor 2'
);
select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'workspace', 'rec-w3', 'workspace', 'ws-a2', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w3', 1, 'dev-a')),
  '1',
  'different workspace scope starts its own cursor sequence'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-a2'),
  1::bigint,
  'ws-a2 cursor incremented independently'
);
select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-a1', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-a1', 1, 'dev-a')),
  '1',
  'account append uses the account cursor, not any workspace cursor'
);
select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'financial-account', 'rec-a2', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-a2', 1, 'dev-a')),
  '2',
  'financial-account kind allowed in account scope and cursor advances to 2'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-a'),
  2::bigint,
  'account appends do not advance workspace cursor'
);
select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'workspace', 'rec-w4', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w4', 1, 'dev-a')),
  '3',
  'workspace cursor continues after account appends'
);
select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'workspace', 'rec-w5', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-w5', 1, 'dev-a')),
  '4',
  'cursor 4 allocated for later workspace record'
);

-- ---------------------------------------------------------------------------
-- List RPC: ordering, pagination, validation, routing, cursor text
-- ---------------------------------------------------------------------------

select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('workspace', 'ws-a', null, 50)),
  'rec-w1,rec-w2,rec-w4,rec-w5',
  'workspace list returns ascending records for scope only'
);
select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('workspace', 'ws-a', '1', 2)),
  'rec-w2,rec-w4',
  'after-cursor pagination returns next page without skips'
);
select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('workspace', 'ws-a', '3', 2)),
  'rec-w5',
  'after-cursor pagination returns remaining records'
);
select is(
  (select count(*)::int from public.list_encrypted_records('workspace', 'ws-a', '4', 50)),
  0,
  'after-cursor beyond last record returns empty page'
);
select is(
  (select count(*)::int from public.list_encrypted_records('workspace', 'ws-a', '999999', 50)),
  0,
  'large after-cursor returns empty page'
);
select is(
  (select pg_typeof(server_cursor)::text
   from public.list_encrypted_records('workspace', 'ws-a', null, 1)),
  'text',
  'server_cursor is returned as text'
);
select is(
  (select format('%s|%s|%s|%s|%s', record_kind, key_scope, scope_id, server_revision, server_cursor)
   from public.list_encrypted_records('account', 'acct-a', null, 50) where record_id = 'rec-a1'),
  'ledger-entry|account|acct-a|1|1',
  'account list returns stored envelope fields and ack fields'
);
select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('account', 'acct-a', null, 50)),
  'rec-a1,rec-a2',
  'account list returns both account kinds'
);
select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('workspace', 'ws-a2', null, 50)),
  'rec-w3',
  'second workspace list isolated to its scope'
);
select is(
  (select (workspace_id is null)::text || '|' || account_id || '|' || server_cursor
   from public.list_encrypted_records('account', 'acct-a', null, 50) where record_id = 'rec-a1'),
  'true|acct-a|1',
  'account-scope record has no workspace tie in stored route'
);

-- list input validation
select throws_ok(
  $q$select * from public.list_encrypted_records('bogus', 'ws-a', null, 50)$q$,
  '22023', null, 'list rejects invalid scope'
);
select throws_ok(
  $q$select * from public.list_encrypted_records(null::text, 'ws-a', null, 50)$q$,
  '22023', null, 'list rejects null scope'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', '', null, 50)$q$,
  '22023', null, 'list rejects empty scope id'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', repeat('w', 129), null, 50)$q$,
  '22023', null, 'list bounds scope id length'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, 0)$q$,
  '22023', null, 'list rejects limit 0'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, 102)$q$,
  '22023', null, 'list rejects limit above 101'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, -1)$q$,
  '22023', null, 'list rejects negative limit'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', '', 50)$q$,
  '22023', null, 'list rejects empty cursor string'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', '-1', 50)$q$,
  '22023', null, 'list rejects negative cursor'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', 'abc', 50)$q$,
  '22023', null, 'list rejects non-digit cursor'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', '1.5', 50)$q$,
  '22023', null, 'list rejects fractional cursor'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', ' 1', 50)$q$,
  '22023', null, 'list rejects whitespace-padded cursor'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', '99999999999999999999', 50)$q$,
  '22023', null, 'list rejects overlong cursor'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', '9223372036854775808', 50)$q$,
  '22023', null, 'list rejects cursor above bigint max'
);
select lives_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', '9223372036854775807', 50)$q$,
  'list accepts bigint max cursor'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-nope', null, 50)$q$,
  'P0002', null, 'list returns not found for missing workspace'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('account', 'acct-nope', null, 50)$q$,
  'P0002', null, 'list returns not found for missing account'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'acct-a', null, 50)$q$,
  'P0002', null, 'list returns not found for wrong scope type'
);

-- ---------------------------------------------------------------------------
-- Active member / account-share read access is read-only
-- ---------------------------------------------------------------------------

reset role;
insert into public.workspace_memberships (workspace_id, user_id, role, status)
values ('ws-a', '22222222-2222-2222-2222-222222222222', 'member', 'active');
insert into public.account_shares (account_id, workspace_id, shared_by_user_id, status)
values ('acct-a', 'ws-b', '11111111-1111-1111-1111-111111111111', 'active');

select tests.act_as('22222222-2222-2222-2222-222222222222');
select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('workspace', 'ws-a', null, 50)),
  'rec-w1,rec-w2,rec-w4,rec-w5',
  'non-owner active member can list workspace records'
);
select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('account', 'acct-a', null, 50)),
  'rec-a1,rec-a2',
  'active account share into active-member workspace can list account records'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a2', null, 50)$q$,
  'P0002', null,
  'share/member without access to another workspace cannot list it'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-ws-a', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-ws-a', 1, 'dev-b')$q$,
  '42501', null,
  'active non-owner member cannot write workspace records'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-b-acct-a', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-acct-a', 1, 'dev-b')$q$,
  '42501', null,
  'active account-share reader cannot write account records'
);
select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-b-acct', 'account', 'acct-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-acct', 1, 'dev-b')),
  '1',
  'B can append to own account scope without any workspace route'
);
select is(
  (select server_cursor::text from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-ws', 'workspace', 'ws-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-ws', 1, 'dev-b')),
  '1',
  'B can append to own workspace scope'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-w1', 'workspace', 'ws-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-global', 1, 'dev-b')$q$,
  '23505', null,
  'another user cannot reuse globally unique record id'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-b'),
  1::bigint,
  'global record id conflict did not allocate B workspace cursor'
);
select is(
  (select string_agg(record_id, ',') from public.list_encrypted_records('workspace', 'ws-a', null, 50) where record_id = 'rec-b-ws-a'),
  null::text,
  'denied workspace writer did not insert a record'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-a'),
  4::bigint,
  'denied workspace writer did not change A workspace cursor'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'account' and scope_id = 'acct-a'),
  2::bigint,
  'denied share writer did not change A account cursor'
);

-- Revoked share/membership removes access
reset role;
update public.workspace_memberships
set status = 'revoked', revoked_at = now()
where workspace_id = 'ws-a' and user_id = '22222222-2222-2222-2222-222222222222';
update public.account_shares
set status = 'revoked', revoked_at = now()
where account_id = 'acct-a' and workspace_id = 'ws-b';
select tests.act_as('22222222-2222-2222-2222-222222222222');
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, 50)$q$,
  'P0002', null,
  'revoked membership cannot list workspace records'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('account', 'acct-a', null, 50)$q$,
  'P0002', null,
  'revoked share cannot list account records'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-revoked', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-revoked', 1, 'dev-b')$q$,
  'P0002', null,
  'revoked member cannot append to workspace'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-b-revoked2', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-revoked2', 1, 'dev-b')$q$,
  'P0002', null,
  'revoked share reader cannot append to account'
);
select is(
  (select string_agg(record_id, ',') from public.list_encrypted_records('workspace', 'ws-b', null, 50)),
  'rec-b-ws',
  'B still lists own workspace after share/membership revocation'
);

-- ---------------------------------------------------------------------------
-- Full-page boundary for the internal limit+1 hasMore probe
-- ---------------------------------------------------------------------------

reset role;
insert into public.workspaces (id, owner_user_id)
values ('ws-bulk', '11111111-1111-1111-1111-111111111111');
insert into public.workspace_memberships (workspace_id, user_id, role, status)
values ('ws-bulk', '11111111-1111-1111-1111-111111111111', 'owner', 'active');
insert into public.sync_cursors (scope, scope_id, workspace_id, last_cursor)
values ('workspace', 'ws-bulk', 'ws-bulk', 101);
insert into public.encrypted_records (
  record_id, actor_user_id, scope, scope_id, workspace_id, account_id, key_scope,
  mutation_id, envelope_version, schema_version, record_kind,
  crypto_algorithm_id, crypto_key_version, crypto_nonce, crypto_ciphertext, crypto_auth_tag,
  local_revision, server_revision, server_cursor
)
select
  'rec-bulk-' || g,
  '11111111-1111-1111-1111-111111111111',
  'workspace', 'ws-bulk', 'ws-bulk', null, 'workspace',
  'mut-bulk-' || g, 1, 1, 'workspace',
  'AES-256-GCM', 1, repeat('A', 16), 'AAAA', repeat('A', 22),
  1, 1, g
from generate_series(1, 101) g;

select tests.act_as('11111111-1111-1111-1111-111111111111');
select is(
  (select count(*)::int from public.list_encrypted_records('workspace', 'ws-bulk', null, 100)),
  100,
  'public max limit 100 returns a full 100-record page'
);
select is(
  (select count(*)::int from public.list_encrypted_records('workspace', 'ws-bulk', null, 101)),
  101,
  'internal limit+1 probe accepts 101 and returns 101 records'
);
select is(
  (select string_agg(record_id, ',' order by server_cursor)
   from public.list_encrypted_records('workspace', 'ws-bulk', '100', 101)),
  'rec-bulk-101',
  'limit+1 probe after cursor 100 returns the remaining record'
);
select is(
  (select count(*)::int from public.list_encrypted_records('workspace', 'ws-bulk', '1', 101)),
  100,
  'limit+1 probe after cursor 1 returns the remaining 100 records'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-bulk', null, 102)$q$,
  '22023', null, 'list rejects limit above 101'
);

-- ---------------------------------------------------------------------------
-- Large cursor text serialization (no JS number precision loss)
-- ---------------------------------------------------------------------------

reset role;
update public.sync_cursors
set last_cursor = 9007199254740993
where scope = 'workspace' and scope_id = 'ws-a';
select tests.act_as('11111111-1111-1111-1111-111111111111');
select is(
  (select format('%s|%s|%s|%s', record_id, server_revision, server_cursor, replayed::text)
   from public.append_encrypted_record(1, 1, 'workspace', 'rec-big', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-big', 1, 'dev-a')),
  'rec-big|1|9007199254740994|false',
  'cursor above JS safe integer returned exactly as text'
);
select is(
  (select server_cursor from public.list_encrypted_records('workspace', 'ws-a', '9007199254740993', 50) where record_id = 'rec-big'),
  '9007199254740994',
  'list returns large cursor as exact decimal text'
);
select is(
  (select string_agg(record_id, ',') from public.list_encrypted_records('workspace', 'ws-a', '9007199254740992', 50)),
  'rec-big',
  'list after large cursor boundary returns only later records'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-a'),
  9007199254740994::bigint,
  'stored cursor is exact bigint'
);
select is(
  (select format('%s|%s', server_cursor, replayed::text)
   from public.append_encrypted_record(1, 1, 'workspace', 'rec-big', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-big', 1, 'dev-a')),
  '9007199254740994|true',
  'large-cursor replay returns the same cursor text'
);

-- ---------------------------------------------------------------------------
-- Append-only enforcement
-- ---------------------------------------------------------------------------

select throws_ok(
  $q$insert into public.encrypted_records (record_id, actor_user_id, scope, scope_id, workspace_id, key_scope, mutation_id, envelope_version, schema_version, record_kind, crypto_algorithm_id, crypto_key_version, crypto_nonce, crypto_ciphertext, crypto_auth_tag, local_revision, server_cursor)
     values ('rec-direct', '11111111-1111-1111-1111-111111111111', 'workspace', 'ws-a', 'ws-a', 'workspace', 'mut-direct', 1, 1, 'workspace', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 1, 99)$q$,
  '42501', null, 'authenticated direct INSERT into encrypted records denied'
);
select throws_ok(
  $q$update public.encrypted_records set crypto_ciphertext = 'AAAB' where record_id = 'rec-w1'$q$,
  '42501', null, 'authenticated direct UPDATE of encrypted records denied'
);
select throws_ok(
  $q$delete from public.encrypted_records where record_id = 'rec-w1'$q$,
  '42501', null, 'authenticated direct DELETE of encrypted records denied'
);
select is(
  (select crypto_ciphertext from public.encrypted_records where record_id = 'rec-w1'),
  'AAAA',
  'append-only record unchanged after denied mutations'
);
select is(
  (select count(*)::int
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in (
       'bootstrap_identity', 'register_device', 'revoke_device',
       'rewrap_identity_password', 'bootstrap_workspace',
       'append_encrypted_record', 'list_encrypted_records'
     )),
  7,
  'public schema exposes only the seven Item 4 RPCs'
);

reset role;
select throws_ok(
  $q$insert into public.encrypted_records (
       record_id, actor_user_id, scope, scope_id, workspace_id, key_scope, mutation_id,
       envelope_version, schema_version, record_kind, crypto_algorithm_id, crypto_key_version,
       crypto_nonce, crypto_ciphertext, crypto_auth_tag, local_revision, server_cursor
     ) values (
       'rec-schema2-direct', '11111111-1111-1111-1111-111111111111', 'workspace', 'ws-a', 'ws-a',
       'workspace', 'mut-schema2-direct', 1, 2, 'workspace', 'AES-256-GCM', 1,
       repeat('A', 16), 'AAAA', repeat('A', 22), 1, 999999
     )$q$,
  '23514', null, 'encrypted_records table check rejects schema_version other than 1'
);

select * from finish();
rollback;
