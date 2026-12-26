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

create or replace function tests.act_as_anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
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
-- Structural / least-privilege checks (as migration owner)
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::int
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in (
       'workspaces', 'workspace_memberships', 'financial_accounts', 'account_shares',
       'user_identity_keys', 'devices', 'data_keys', 'wrapped_data_keys',
       'sync_cursors', 'encrypted_records'
     )
     and c.relrowsecurity),
  10,
  'RLS enabled on every Item 4 table'
);

select is(
  (select count(*)::int
   from unnest(array[
     'workspaces', 'workspace_memberships', 'financial_accounts', 'account_shares',
     'user_identity_keys', 'devices', 'data_keys', 'wrapped_data_keys',
     'sync_cursors', 'encrypted_records'
   ]) t
   where has_table_privilege('anon', ('public.' || t)::regclass, 'SELECT')),
  0,
  'anon has no table privileges'
);

select is(
  (select count(*)::int
   from unnest(array[
     'workspaces', 'workspace_memberships', 'financial_accounts', 'account_shares',
     'user_identity_keys', 'devices', 'data_keys', 'wrapped_data_keys',
     'sync_cursors', 'encrypted_records'
   ]) t
   where has_table_privilege('authenticated', ('public.' || t)::regclass, 'SELECT')),
  10,
  'authenticated has SELECT on every Item 4 table'
);

select is(
  (select count(*)::int
   from unnest(array[
     'workspaces', 'workspace_memberships', 'financial_accounts', 'account_shares',
     'user_identity_keys', 'devices', 'data_keys', 'wrapped_data_keys',
     'sync_cursors', 'encrypted_records'
   ]) t
   where has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT')
      or has_table_privilege('authenticated', ('public.' || t)::regclass, 'UPDATE')
      or has_table_privilege('authenticated', ('public.' || t)::regclass, 'DELETE')),
  0,
  'authenticated has no direct INSERT/UPDATE/DELETE on any Item 4 table'
);

select is(
  (select count(*)::int
   from unnest(array[
     'workspace_memberships', 'financial_accounts', 'account_shares',
     'user_identity_keys', 'devices', 'data_keys', 'wrapped_data_keys',
     'sync_cursors', 'encrypted_records'
   ]) t
   where has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT')),
  0,
  'direct INSERT remains revoked on child tables'
);

select is(
  (select count(*)::int
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in (
       'bootstrap_identity', 'register_device', 'revoke_device',
       'rewrap_identity_password', 'bootstrap_workspace',
       'append_encrypted_record', 'list_encrypted_records'
     )
     and has_function_privilege('anon', p.oid, 'EXECUTE')),
  0,
  'anon cannot execute any Item 4 RPC'
);

select is(
  (select count(*)::int
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in (
       'bootstrap_identity', 'register_device', 'revoke_device',
       'rewrap_identity_password', 'bootstrap_workspace',
       'append_encrypted_record', 'list_encrypted_records'
     )
     and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  7,
  'authenticated can execute exactly the seven Item 4 RPCs'
);

select is(has_schema_privilege('anon', 'private', 'USAGE'), false, 'anon has no usage on private schema');
select is(has_schema_privilege('authenticated', 'private', 'USAGE'), true, 'authenticated has usage on private schema only for RLS helpers');
select is(has_function_privilege('authenticated', 'private.is_password_wrap(jsonb)', 'EXECUTE'), false, 'authenticated cannot execute private validation helpers');
select is(has_function_privilege('authenticated', 'private.is_data_key_bundle(jsonb)', 'EXECUTE'), false, 'authenticated cannot execute data-key validation helper');
select is(has_function_privilege('anon', 'private.is_active_workspace_member(text)', 'EXECUTE'), false, 'anon cannot execute authorization helpers');
select is(has_function_privilege('authenticated', 'private.is_active_workspace_member(text)', 'EXECUTE'), true, 'authenticated can execute fixed authorization helpers for RLS');

-- ---------------------------------------------------------------------------
-- Fixtures (synthetic users and data)
-- ---------------------------------------------------------------------------

insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at, email_confirmed_at)
values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@example.test', now(), now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@example.test', now(), now(), now());

-- A: identity, second device, workspace+account, workspace and account records
select tests.act_as('11111111-1111-1111-1111-111111111111');
select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-a');
select public.register_device('dev-a2');
select public.bootstrap_workspace('ws-a', 'acct-a', tests.key_bundle('key-ws-a'), tests.key_bundle('key-acct-a'), 'dev-a');
select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-wa1', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-wa1', 1, 'dev-a');
select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-aa1', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-aa1', 1, 'dev-a');

-- B: identity, workspace (no account), workspace record
reset role;
select tests.act_as('22222222-2222-2222-2222-222222222222');
select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-b');
select public.bootstrap_workspace('ws-b', null, tests.key_bundle('key-ws-b'), null, 'dev-b');
select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-wb1', 'workspace', 'ws-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-wb1', 1, 'dev-b');

-- ---------------------------------------------------------------------------
-- Owner visibility
-- ---------------------------------------------------------------------------

select is((select count(*)::int from public.workspaces), 1, 'B sees only own workspace');
select is((select count(*)::int from public.workspace_memberships), 1, 'B sees only own membership');
select is((select count(*)::int from public.financial_accounts), 0, 'B sees no financial accounts before any share');
select is((select count(*)::int from public.account_shares), 0, 'B sees no account shares before any share');
select is((select count(*)::int from public.user_identity_keys), 1, 'B sees only own identity key');
select is((select count(*)::int from public.user_identity_keys where user_id = '11111111-1111-1111-1111-111111111111'), 0, 'B cannot see A identity key');
select is((select count(*)::int from public.devices), 1, 'B sees only own device');
select is((select count(*)::int from public.data_keys), 1, 'B sees only own workspace data key');
select is((select count(*)::int from public.wrapped_data_keys), 1, 'B sees only own wrapped data key');
select is((select count(*)::int from public.sync_cursors), 1, 'B sees only own cursor');
select is((select count(*)::int from public.encrypted_records), 1, 'B sees only own encrypted record');
select is((select count(*)::int from public.workspaces where id = 'ws-a'), 0, 'B cannot see A workspace row');
select is((select count(*)::int from public.encrypted_records where record_id in ('rec-wa1', 'rec-aa1')), 0, 'B cannot see A encrypted records');

select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, 50)$q$,
  'P0002', null,
  'B cannot list A workspace records'
);

-- B reading own workspace records
select is(
  (select string_agg(record_id, ',') from public.list_encrypted_records('workspace', 'ws-b', null, 50)),
  'rec-wb1',
  'B can list own workspace records'
);

reset role;

-- A visibility and read RPC
select tests.act_as('11111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.workspaces), 1, 'A sees own workspace only');
select is((select count(*)::int from public.workspace_memberships), 1, 'A sees own membership only');
select is((select count(*)::int from public.financial_accounts), 1, 'A sees own financial account');
select is((select count(*)::int from public.account_shares), 0, 'A sees no shares before sharing');
select is((select count(*)::int from public.user_identity_keys), 1, 'A sees own identity key');
select is((select count(*)::int from public.devices), 2, 'A sees both own devices');
select is((select count(*)::int from public.data_keys), 2, 'A sees own workspace and account data keys');
select is((select count(*)::int from public.wrapped_data_keys), 2, 'A sees own two wrapped data keys');
select is((select count(*)::int from public.sync_cursors), 2, 'A sees separate workspace and account cursors');
select is((select count(*)::int from public.encrypted_records), 2, 'A sees own workspace and account records');
select is(
  (select string_agg(record_id, ',' order by server_cursor) from public.list_encrypted_records('workspace', 'ws-a', null, 50)),
  'rec-wa1',
  'A lists workspace record'
);
select is(
  (select string_agg(record_id, ',' order by server_cursor) from public.list_encrypted_records('account', 'acct-a', null, 50)),
  'rec-aa1',
  'A lists account record without any workspace scope'
);

-- ---------------------------------------------------------------------------
-- Account share into a workspace where B has active membership (read-only)
-- ---------------------------------------------------------------------------

reset role;
insert into public.account_shares (account_id, workspace_id, shared_by_user_id, status)
values ('acct-a', 'ws-b', '11111111-1111-1111-1111-111111111111', 'active');
-- A wrap addressed to B for the shared account key; visible only while B has scoped access
insert into public.wrapped_data_keys (data_key_id, recipient_user_id, wrap)
values ('key-acct-a', '22222222-2222-2222-2222-222222222222', tests.data_key_wrap());

select tests.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.account_shares), 1, 'B sees active account share into own active workspace');
select is((select count(*)::int from public.financial_accounts), 1, 'B sees shared account via active share + active membership');
select is((select count(*)::int from public.data_keys), 2, 'B sees shared account data-key metadata');
select is((select count(*)::int from public.data_keys where scope = 'account'), 1, 'B sees account-scope data key metadata');
select is((select count(*)::int from public.wrapped_data_keys), 2, 'B sees own wrap plus shared-account wrap addressed to B, never wraps addressed to A');
select is((select count(*)::int from public.sync_cursors), 2, 'B sees workspace and shared account cursors');
select is((select count(*)::int from public.encrypted_records), 2, 'B sees shared account record plus own workspace record');
select is((select count(*)::int from public.encrypted_records where record_id = 'rec-aa1'), 1, 'B sees shared account scope record');
select is((select count(*)::int from public.encrypted_records where record_id = 'rec-wa1'), 0, 'B does not see unrelated A workspace record');
select is(
  (select string_agg(record_id, ',' order by server_cursor) from public.list_encrypted_records('account', 'acct-a', null, 50)),
  'rec-aa1',
  'B lists shared account records via RLS'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, 50)$q$,
  'P0002', null,
  'B still cannot list A workspace'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'ledger-entry', 'rec-b-write', 'account', 'acct-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-write', 1, 'dev-b')$q$,
  '42501', null,
  'active account-share reader cannot append account records (read-only)'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-write2', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-write2', 1, 'dev-b')$q$,
  'P0002', null,
  'non-member cannot append to A workspace'
);
select is(
  (select last_cursor from public.sync_cursors where scope = 'account' and scope_id = 'acct-a'),
  1::bigint,
  'failed share-writer append did not allocate a cursor'
);

-- Share fixture is visible to account owner A
reset role;
select tests.act_as('11111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.account_shares), 1, 'account owner sees share row');

-- ---------------------------------------------------------------------------
-- Share without active membership and revoked membership remove access
-- ---------------------------------------------------------------------------

reset role;
-- Share into a workspace where B has no membership
insert into public.account_shares (account_id, workspace_id, shared_by_user_id, status)
values ('acct-a', 'ws-a', '11111111-1111-1111-1111-111111111111', 'active');
-- Revoke B's membership in ws-b (B still owns the workspace row)
update public.workspace_memberships
set status = 'revoked', revoked_at = now()
where workspace_id = 'ws-b' and user_id = '22222222-2222-2222-2222-222222222222';

select tests.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.workspaces), 1, 'revoked member still sees workspace row they own');
select is((select count(*)::int from public.workspace_memberships), 1, 'member can see own revoked membership row');
select is((select count(*)::int from public.account_shares), 0, 'share without active membership is invisible');
select is((select count(*)::int from public.financial_accounts), 0, 'revoked membership removes shared account access');
select is((select count(*)::int from public.data_keys), 0, 'revoked membership removes shared data key access');
select is((select count(*)::int from public.wrapped_data_keys), 0, 'revoked membership removes wrapped key visibility');
select is((select count(*)::int from public.sync_cursors), 0, 'revoked membership removes cursor access');
select is((select count(*)::int from public.encrypted_records), 0, 'revoked membership removes encrypted record access');
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-b', null, 50)$q$,
  'P0002', null,
  'revoked member cannot list workspace records'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('account', 'acct-a', null, 50)$q$,
  'P0002', null,
  'share without active membership cannot list account records'
);

-- Restore membership: ws-b active share grants access again
reset role;
update public.workspace_memberships
set status = 'active', revoked_at = null
where workspace_id = 'ws-b' and user_id = '22222222-2222-2222-2222-222222222222';
select tests.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.financial_accounts), 1, 'restored active membership restores shared account read');
select is(
  (select string_agg(record_id, ',') from public.list_encrypted_records('account', 'acct-a', null, 50)),
  'rec-aa1',
  'restored active membership restores shared account records'
);

-- Revoke the share into ws-b: B loses account access (ws-a share has no active membership)
reset role;
update public.account_shares
set status = 'revoked', revoked_at = now()
where account_id = 'acct-a' and workspace_id = 'ws-b';
select tests.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.account_shares where status = 'revoked'), 1, 'revoked share row remains visible to sharing workspace active member without granting access');
select is((select count(*)::int from public.financial_accounts), 0, 'revoked share removes account access');
select is((select count(*)::int from public.encrypted_records), 1, 'revoked share leaves only own workspace record');
select throws_ok(
  $q$select * from public.list_encrypted_records('account', 'acct-a', null, 50)$q$,
  'P0002', null,
  'revoked share cannot list account records'
);

-- ---------------------------------------------------------------------------
-- Non-owner workspace member: read-only workspace access
-- ---------------------------------------------------------------------------

reset role;
insert into public.workspace_memberships (workspace_id, user_id, role, status)
values ('ws-a', '22222222-2222-2222-2222-222222222222', 'member', 'active');
select tests.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.workspaces), 2, 'non-owner member sees A workspace');
select is((select count(*)::int from public.encrypted_records where record_id = 'rec-wa1'), 1, 'non-owner member can read workspace records');
select is(
  (select string_agg(record_id, ',') from public.list_encrypted_records('workspace', 'ws-a', null, 50)),
  'rec-wa1',
  'non-owner member can list workspace records'
);
select is(private.is_active_workspace_member('ws-a'), true, 'helper derives active member from auth.uid()');
select is(private.is_workspace_owner('ws-a'), false, 'helper denies non-owner');
select is(private.is_workspace_owner_member('ws-a'), false, 'helper denies non-owner write authority');
select is(private.owns_account('acct-a'), false, 'helper denies non-owner account authority');
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-member-write', 'workspace', 'ws-a', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-member-write', 1, 'dev-b')$q$,
  '42501', null,
  'non-owner workspace member is read-only'
);
select throws_ok(
  $q$select private.is_password_wrap(tests.password_wrap())$q$,
  '42501', null,
  'authenticated cannot call private validation helpers directly'
);

-- Revoke membership: derived access removed
reset role;
update public.workspace_memberships
set status = 'revoked', revoked_at = now()
where workspace_id = 'ws-a' and user_id = '22222222-2222-2222-2222-222222222222';
select tests.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.encrypted_records where record_id = 'rec-wa1'), 0, 'revoked membership removes workspace record read');
select is(private.is_active_workspace_member('ws-a'), false, 'helper reflects revoked membership');
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-a', null, 50)$q$,
  'P0002', null,
  'revoked membership cannot list workspace records'
);

-- ---------------------------------------------------------------------------
-- Anon and direct-write denials
-- ---------------------------------------------------------------------------

reset role;
select tests.act_as_anon();
select throws_ok($q$select * from public.workspaces$q$, '42501', null, 'anon cannot select workspaces');
select throws_ok($q$select * from public.encrypted_records$q$, '42501', null, 'anon cannot select encrypted records');
select throws_ok($q$select * from public.list_encrypted_records('workspace', 'ws-b', null, 50)$q$, '42501', null, 'anon cannot execute read RPC');
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-anon')$q$,
  '42501', null,
  'anon cannot execute bootstrap_identity'
);
select throws_ok($q$select private.is_active_workspace_member('ws-b')$q$, '42501', null, 'anon cannot execute private helper');

reset role;
select tests.act_as('11111111-1111-1111-1111-111111111111');
select throws_ok(
  $q$insert into public.workspaces (id, owner_user_id) values ('direct-ws', '11111111-1111-1111-1111-111111111111')$q$,
  '42501', null,
  'authenticated direct INSERT into workspaces denied'
);
select throws_ok(
  $q$insert into public.devices (device_id, user_id) values ('direct-dev', '11111111-1111-1111-1111-111111111111')$q$,
  '42501', null,
  'authenticated direct INSERT into devices denied'
);
select throws_ok(
  $q$insert into public.user_identity_keys (user_id, identity_public_key, key_version, password_wrap, recovery_wrap) values ('11111111-1111-1111-1111-111111111111', tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap())$q$,
  '42501', null,
  'authenticated direct INSERT into identity keys denied'
);
select throws_ok(
  $q$insert into public.sync_cursors (scope, scope_id, workspace_id, last_cursor) values ('workspace', 'ws-direct', 'ws-direct', 0)$q$,
  '42501', null,
  'authenticated direct INSERT into sync cursors denied'
);
select throws_ok(
  $q$insert into public.data_keys (id, scope, account_id, key_version, created_by) values ('direct-key', 'account', 'acct-a', 1, '11111111-1111-1111-1111-111111111111')$q$,
  '42501', null,
  'authenticated direct INSERT into data keys denied'
);
select throws_ok(
  $q$insert into public.wrapped_data_keys (data_key_id, recipient_user_id, wrap) values ('key-ws-a', '11111111-1111-1111-1111-111111111111', tests.data_key_wrap())$q$,
  '42501', null,
  'authenticated direct INSERT into wrapped data keys denied'
);
select throws_ok(
  $q$insert into public.account_shares (account_id, workspace_id, shared_by_user_id) values ('acct-a', 'ws-b', '11111111-1111-1111-1111-111111111111')$q$,
  '42501', null,
  'authenticated direct INSERT into account shares denied'
);
select throws_ok(
  $q$insert into public.workspace_memberships (workspace_id, user_id, role, status) values ('ws-a', '22222222-2222-2222-2222-222222222222', 'member', 'active')$q$,
  '42501', null,
  'authenticated direct INSERT into memberships denied'
);
select throws_ok(
  $q$insert into public.financial_accounts (id, owner_user_id) values ('direct-acct', '11111111-1111-1111-1111-111111111111')$q$,
  '42501', null,
  'authenticated direct INSERT into financial accounts denied'
);
select throws_ok(
  $q$insert into public.encrypted_records (record_id, actor_user_id, scope, scope_id, workspace_id, key_scope, mutation_id, envelope_version, schema_version, record_kind, crypto_algorithm_id, crypto_key_version, crypto_nonce, crypto_ciphertext, crypto_auth_tag, local_revision, server_cursor)
     values ('direct-rec', '11111111-1111-1111-1111-111111111111', 'workspace', 'ws-a', 'ws-a', 'workspace', 'direct-mut', 1, 1, 'workspace', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 1, 99)$q$,
  '42501', null,
  'authenticated direct INSERT into encrypted records denied'
);
select throws_ok(
  $q$update public.encrypted_records set crypto_ciphertext = 'AAAB' where record_id = 'rec-wa1'$q$,
  '42501', null,
  'authenticated direct UPDATE of encrypted records denied'
);
select throws_ok(
  $q$delete from public.encrypted_records where record_id = 'rec-wa1'$q$,
  '42501', null,
  'authenticated direct DELETE of encrypted records denied'
);
select throws_ok(
  $q$update public.workspaces set owner_user_id = owner_user_id$q$,
  '42501', null,
  'authenticated direct UPDATE of workspaces denied'
);

select is(
  (select count(*)::int from public.encrypted_records where record_id = 'rec-wa1'),
  1,
  'encrypted records remain append-only and unchanged after denied writes'
);

select * from finish();
rollback;
