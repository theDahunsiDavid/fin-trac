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
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@example.test', now(), now(), now()),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@example.test', now(), now(), now());

select tests.act_as('11111111-1111-1111-1111-111111111111');
select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-a');
select public.register_device('dev-a2');
select public.bootstrap_workspace('ws-a', 'acct-a', tests.key_bundle('key-ws-a'), tests.key_bundle('key-acct-a'), 'dev-a');

reset role;
select tests.act_as('22222222-2222-2222-2222-222222222222');
select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-b');
select public.register_device('dev-b2');
select public.bootstrap_workspace('ws-b', 'acct-b', tests.key_bundle('key-ws-b'), tests.key_bundle('key-acct-b'), 'dev-b');

reset role;
select tests.act_as('33333333-3333-3333-3333-333333333333');
select public.register_device('dev-c');

-- ---------------------------------------------------------------------------
-- Unauthenticated calls (authenticated role without sub claim)
-- ---------------------------------------------------------------------------

reset role;
select tests.act_as_unauthenticated();
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-x')$q$,
  '28000', null, 'bootstrap_identity requires auth.uid()'
);
select throws_ok($q$select public.register_device('dev-x')$q$, '28000', null, 'register_device requires auth.uid()');
select throws_ok($q$select public.revoke_device('dev-x', 'dev-x')$q$, '28000', null, 'revoke_device requires auth.uid()');
select throws_ok($q$select public.rewrap_identity_password(1, tests.password_wrap(), 'dev-a')$q$, '28000', null, 'rewrap requires auth.uid()');
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x'), null, 'dev-a')$q$,
  '28000', null, 'bootstrap_workspace requires auth.uid()'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-x', 'workspace', 'ws-x', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-x', 1, 'dev-x')$q$,
  '28000', null, 'append requires auth.uid()'
);
select throws_ok(
  $q$select * from public.list_encrypted_records('workspace', 'ws-x', null, 50)$q$,
  '28000', null, 'list requires auth.uid()'
);

-- ---------------------------------------------------------------------------
-- bootstrap_identity validation and one-time bootstrap
-- ---------------------------------------------------------------------------

reset role;
select tests.act_as('11111111-1111-1111-1111-111111111111');

select throws_ok(
  $q$select public.bootstrap_identity(repeat('A', 86), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'identity public key must be a 65-byte point'
);
select throws_ok(
  $q$select public.bootstrap_identity(repeat('A', 86) || '+', 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'identity public key must be base64url'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 0, tests.password_wrap(), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'key version must be positive'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap() - 'nonce', tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap requires nonce'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap() || '{"extra":1}'::jsonb, tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap rejects unknown fields'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{wrapVersion}', '2'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap requires wrapVersion 1'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{algorithmId}', '"AES-128-GCM"'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap requires AES-256-GCM'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{kdf,name}', '"scrypt"'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap requires PBKDF2'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{kdf,iterations}', '0'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap iterations must be positive'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{kdf,iterations}', '99999'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap iterations below production minimum rejected'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{kdf,iterations}', '2000001'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap iterations above maximum rejected'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{kdf,iterations}', '2000000'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '23505', null, 'password wrap at maximum bound passes validation and hits identity conflict'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{kdf,salt}', '"AAAA"'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap salt must be at least 16 bytes'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{nonce}', '"AAAA"'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap nonce must be 12 bytes'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{authTag}', '"AAAA"'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap authTag must be 16 bytes'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{ciphertext}', '"AA+A"'::jsonb), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap ciphertext must be strict base64url'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{kdf,salt}', to_jsonb(repeat('B', 22))), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap salt rejects non-canonical base64url pad bits'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, jsonb_set(tests.password_wrap(), '{authTag}', to_jsonb(repeat('B', 22))), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap auth tag rejects non-canonical base64url pad bits'
);
select throws_ok(
  $q$select public.bootstrap_identity(repeat('A', 86) || 'B', 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'identity public key rejects non-canonical base64url pad bits'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap() - 'authTag', 'dev-x')$q$,
  '22023', null, 'recovery wrap requires authTag'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap() || '{"kdf":{}}'::jsonb, 'dev-x')$q$,
  '22023', null, 'recovery wrap rejects extra fields'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(2), tests.recovery_wrap(), 'dev-x')$q$,
  '22023', null, 'password wrap key version must match identity key version'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(2), 'dev-x')$q$,
  '22023', null, 'recovery wrap key version must match identity key version'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), '')$q$,
  '22023', null, 'bootstrap device id cannot be empty'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), repeat('d', 129))$q$,
  '22023', null, 'bootstrap device id bounded to 128 chars'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), '   ')$q$,
  '22023', null, 'bootstrap device id must be nonblank'
);
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-a3')$q$,
  '23505', null, 'identity bootstrap is one-time per user'
);
select is((select count(*)::int from public.user_identity_keys), 1, 'failed duplicate bootstrap does not create another identity');
select is((select count(*)::int from public.devices), 2, 'failed duplicate bootstrap does not register another device');
select is((select revision from public.user_identity_keys), 1::bigint, 'identity revision unchanged after duplicate bootstrap');

-- C: device exists before identity; bootstrap identity must roll back on device conflict
reset role;
select tests.act_as('33333333-3333-3333-3333-333333333333');
select throws_ok(
  $q$select public.bootstrap_identity(tests.identity_public_key(), 1, tests.password_wrap(), tests.recovery_wrap(), 'dev-c')$q$,
  '23505', null,
  'bootstrap_identity rolls back identity insert when device id conflicts'
);
select is((select count(*)::int from public.user_identity_keys), 0, 'no identity row remains after failed device insert');
select is((select count(*)::int from public.devices where device_id = 'dev-c'), 1, 'existing device row remains after failed bootstrap');
select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap(), 'dev-c')$q$,
  'P0002', null,
  'rewrap without identity returns not found'
);

-- ---------------------------------------------------------------------------
-- Device registration and revocation
-- ---------------------------------------------------------------------------

reset role;
select tests.act_as('22222222-2222-2222-2222-222222222222');

select is(
  (select public.register_device('dev-b3')->>'deviceId'),
  'dev-b3',
  'authenticated caller can register a new device without an active device header'
);
select throws_ok($q$select public.register_device('dev-b3')$q$, '23505', null, 'duplicate device id conflicts for same user');
select throws_ok(
  $q$select public.register_device('')$q$,
  '22023', null,
  'register_device rejects empty device id'
);
select throws_ok(
  $q$select public.register_device(repeat('d', 129))$q$,
  '22023', null,
  'register_device bounds device id length'
);
select throws_ok($q$select public.revoke_device('', 'dev-b2')$q$, '42501', null, 'revoke_device rejects empty acting device id');
select throws_ok($q$select public.revoke_device('nope', 'dev-b2')$q$, '42501', null, 'revoke_device rejects unknown acting device id');
select throws_ok($q$select public.revoke_device('dev-b', '')$q$, '22023', null, 'revoke_device rejects empty target device id');
select throws_ok($q$select public.revoke_device('dev-b', 'nope')$q$, 'P0002', null, 'revoke_device returns not found for unknown target device');

-- A cannot register B's existing device id or revoke it; B cannot use A's acting device
reset role;
select tests.act_as('11111111-1111-1111-1111-111111111111');
select throws_ok($q$select public.register_device('dev-b3')$q$, '23505', null, 'another user cannot reuse an existing device id');
select throws_ok($q$select public.revoke_device('dev-a', 'dev-b3')$q$, 'P0002', null, 'another user cannot revoke a device they do not own');

reset role;
select tests.act_as('22222222-2222-2222-2222-222222222222');
select throws_ok($q$select public.revoke_device('dev-a', 'dev-b2')$q$, '42501', null, 'revoke_device rejects another user acting device');
select lives_ok($q$select public.revoke_device('dev-b', 'dev-b2')$q$, 'owner can revoke own device with active acting device');
select is((select revoked_at is not null from public.devices where device_id = 'dev-b2'), true, 'revoked device has revoked_at set');
select is(
  (select (public.revoke_device('dev-b', 'dev-b2')->>'revokedAt')::timestamptz),
  (select revoked_at from public.devices where device_id = 'dev-b2'),
  're-revoking keeps the original revoked_at'
);
select throws_ok($q$select public.revoke_device('dev-b2', 'dev-b3')$q$, '42501', null, 'revoked acting device cannot revoke another device');
select throws_ok($q$select public.register_device('dev-b2')$q$, '23505', null, 'revoked device id cannot be re-registered');
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-revoked-dev', 'workspace', 'ws-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-revoked-dev', 1, 'dev-b2')$q$,
  '42501', null,
  'revoked device cannot append records'
);
select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap(), 'dev-b2')$q$,
  '42501', null,
  'revoked device cannot rewrap password'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-b-revoked-dev', null, tests.key_bundle('key-ws-b-revoked-dev'), null, 'dev-b2')$q$,
  '42501', null,
  'revoked device cannot bootstrap workspace'
);

-- Revoking the current/last acting device is allowed; registration still works via JWT
select lives_ok($q$select public.revoke_device('dev-b', 'dev-b')$q$, 'acting device may revoke itself (current/last device)');
select lives_ok($q$select public.revoke_device('dev-b3', 'dev-b3')$q$, 'remaining last acting device may revoke itself');
select is(
  (select count(*)::int from public.devices where user_id = '22222222-2222-2222-2222-222222222222' and revoked_at is null),
  0,
  'no active devices remain after revoking current/last devices'
);
select public.register_device('dev-b-last');
select is(
  (select count(*)::int from public.devices where user_id = '22222222-2222-2222-2222-222222222222' and revoked_at is null),
  1,
  'new replacement device is active after revoking all prior devices'
);
select lives_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-new-dev', 'workspace', 'ws-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-new-dev', 1, 'dev-b-last')$q$,
  'replacement device can append records'
);
select throws_ok(
  $q$select * from public.append_encrypted_record(1, 1, 'workspace', 'rec-b-old-dev', 'workspace', 'ws-b', 'AES-256-GCM', 1, tests.nonce(), tests.ciphertext(), tests.auth_tag(), 'mut-b-old-dev', 1, 'dev-b')$q$,
  '42501', null,
  'revoked earlier device remains rejected'
);

-- ---------------------------------------------------------------------------
-- rewrap_identity_password
-- ---------------------------------------------------------------------------

reset role;
select tests.act_as('11111111-1111-1111-1111-111111111111');

select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap(), '')$q$,
  '42501', null,
  'rewrap rejects missing device id'
);
select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap(), 'nope')$q$,
  '42501', null,
  'rewrap rejects unknown device id'
);
select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap(), 'dev-b-last')$q$,
  '42501', null,
  'rewrap rejects another user device id'
);
select throws_ok(
  $q$select public.rewrap_identity_password(0, tests.password_wrap(), 'dev-a')$q$,
  '22023', null,
  'rewrap requires positive expected revision'
);
select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap() - 'authTag', 'dev-a')$q$,
  '22023', null,
  'rewrap validates password wrap shape'
);
select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap(2), 'dev-a')$q$,
  '22023', null,
  'rewrap password wrap key version must match identity key version'
);
select throws_ok(
  $q$select public.rewrap_identity_password(99, tests.password_wrap(), 'dev-a')$q$,
  '23505', null,
  'rewrap rejects stale expected revision'
);
select is((select revision from public.user_identity_keys), 1::bigint, 'stale rewrap leaves revision unchanged');
select is(
  (select password_wrap = tests.password_wrap() from public.user_identity_keys),
  true,
  'stale rewrap leaves password wrap unchanged'
);

select is(
  (select public.rewrap_identity_password(
     1,
     jsonb_set(jsonb_set(tests.password_wrap(), '{ciphertext}', '"AAAB"'::jsonb), '{nonce}', to_jsonb(repeat('C', 16))),
     'dev-a'
   )->>'revision'),
  '2',
  'rewrap with expected revision returns incremented revision'
);
select is((select revision from public.user_identity_keys), 2::bigint, 'rewrap increments revision to 2');
select is(
  (select password_wrap->>'ciphertext' from public.user_identity_keys),
  'AAAB',
  'rewrap updates only the password wrap ciphertext'
);
select is(
  (select password_wrap->>'nonce' from public.user_identity_keys),
  repeat('C', 16),
  'rewrap uses the supplied fresh nonce'
);
select is(
  (select recovery_wrap = tests.recovery_wrap() from public.user_identity_keys),
  true,
  'rewrap preserves the recovery wrap'
);
select is(
  (select identity_public_key from public.user_identity_keys),
  tests.identity_public_key(),
  'rewrap preserves the identity public key'
);
select is(
  (select key_version from public.user_identity_keys),
  1,
  'rewrap preserves identity key version'
);
select throws_ok(
  $q$select public.rewrap_identity_password(1, tests.password_wrap(), 'dev-a')$q$,
  '23505', null,
  'rewrap rejects previously consumed revision'
);
select is(
  (select public.rewrap_identity_password(
     2,
     jsonb_set(tests.password_wrap(), '{ciphertext}', '"AAAC"'::jsonb),
     'dev-a'
   )->>'revision'),
  '3',
  'rewrap with current revision advances to 3'
);
select is((select password_wrap->>'ciphertext' from public.user_identity_keys), 'AAAC', 'second rewrap updates password wrap');

-- ---------------------------------------------------------------------------
-- bootstrap_workspace validation
-- ---------------------------------------------------------------------------

select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x'), null, '')$q$,
  '42501', null,
  'bootstrap_workspace rejects missing device id'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x'), null, 'nope')$q$,
  '42501', null,
  'bootstrap_workspace rejects unknown device id'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x'), null, 'dev-b-last')$q$,
  '42501', null,
  'bootstrap_workspace rejects another user device id'
);
select throws_ok(
  $q$select public.bootstrap_workspace('', null, tests.key_bundle('key-ws-x'), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects empty workspace id'
);
select throws_ok(
  $q$select public.bootstrap_workspace(repeat('w', 129), null, tests.key_bundle('key-ws-x'), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace bounds workspace id length'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, null::jsonb, null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace requires workspace key bundle'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, '{}'::jsonb, null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects empty workspace key bundle'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x') - 'wrap', null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace requires key bundle wrap'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x') || '{"extra":1}'::jsonb, null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects unknown bundle fields'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle(''), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects empty data key id'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x', 0), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects non-positive key version'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,algorithmId}', '"AES-256-GCM"'::jsonb), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace validates data-key wrap algorithm id'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,ephemeralPublicKey}', '"AAAA"'::jsonb), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace validates ephemeral public key length'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,salt}', '"AAAA"'::jsonb), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace validates wrap salt length'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,nonce}', '"AAAA"'::jsonb), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace validates wrap nonce length'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,authTag}', '"AAAA"'::jsonb), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace validates wrap auth tag length'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,ciphertext}', '"AA+A"'::jsonb), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace validates wrap ciphertext base64url'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,salt}', to_jsonb(repeat('B', 22))), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects non-canonical wrap salt pad bits'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, jsonb_set(tests.key_bundle('key-ws-x'), '{wrap,ephemeralPublicKey}', to_jsonb(repeat('A', 86) || 'B')), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects non-canonical ephemeral key pad bits'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x') || jsonb_build_object('wrap', tests.data_key_wrap() || '{"extra":1}'::jsonb), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects unknown data-key wrap fields'
);

-- account/key pair consistency
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', 'acct-x', tests.key_bundle('key-ws-x'), null, 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace requires account key when account id is supplied'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', null, tests.key_bundle('key-ws-x'), tests.key_bundle('key-acct-x'), 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects account key without account id'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', '', tests.key_bundle('key-ws-x'), tests.key_bundle('key-acct-x'), 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects empty account id'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', repeat('a', 129), tests.key_bundle('key-ws-x'), tests.key_bundle('key-acct-x'), 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace bounds account id length'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', 'acct-x', tests.key_bundle('key-ws-x'), tests.key_bundle('key-acct-x') - 'wrap', 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace validates account key bundle'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-x', 'acct-x', tests.key_bundle('same-key'), tests.key_bundle('same-key'), 'dev-a')$q$,
  '22023', null,
  'bootstrap_workspace rejects the same data key id for workspace and account'
);

-- duplicates
select throws_ok(
  $q$select public.bootstrap_workspace('ws-a', null, tests.key_bundle('key-ws-dup'), null, 'dev-a')$q$,
  '23505', null,
  'duplicate workspace id conflicts'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-dup-acct', 'acct-a', tests.key_bundle('key-ws-dupa'), tests.key_bundle('key-acct-dupa'), 'dev-a')$q$,
  '23505', null,
  'duplicate account id conflicts'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-dupkey', null, tests.key_bundle('key-ws-a'), null, 'dev-a')$q$,
  '23505', null,
  'duplicate data key id conflicts and rolls back workspace insert'
);
select throws_ok(
  $q$select public.bootstrap_workspace('ws-rollback', 'acct-rollback', tests.key_bundle('key-ws-rollback'), tests.key_bundle('key-ws-a'), 'dev-a')$q$,
  '23505', null,
  'account key collision after workspace inserts rolls back the whole bootstrap'
);

select is((select count(*)::int from public.workspaces where id in ('ws-dup-acct', 'ws-dupkey', 'ws-rollback')), 0, 'failed bootstrap leaves no workspaces');
select is((select count(*)::int from public.financial_accounts where id = 'acct-rollback'), 0, 'failed bootstrap leaves no financial account');
select is(
  (select count(*)::int from public.sync_cursors where scope_id in ('ws-dup-acct', 'ws-dupkey', 'ws-rollback', 'acct-rollback')),
  0,
  'failed bootstrap leaves no cursor rows'
);
select is(
  (select count(*)::int from public.workspace_memberships where workspace_id in ('ws-dup-acct', 'ws-dupkey', 'ws-rollback')),
  0,
  'failed bootstrap leaves no memberships'
);
select is(
  (select count(*)::int from public.data_keys where workspace_id in ('ws-dup-acct', 'ws-dupkey', 'ws-rollback') or account_id = 'acct-rollback' or id in ('key-ws-dup', 'key-ws-dupa', 'key-acct-dupa', 'key-ws-rollback')),
  0,
  'failed bootstrap leaves no data keys'
);
select is(
  (select count(*)::int from public.wrapped_data_keys where data_key_id in ('key-ws-dup', 'key-ws-dupa', 'key-acct-dupa', 'key-ws-rollback')),
  0,
  'failed bootstrap leaves no wrapped data keys'
);

-- ---------------------------------------------------------------------------
-- Valid workspace bootstrap: with and without account
-- ---------------------------------------------------------------------------

select is(
  (select public.bootstrap_workspace('ws-noacct', null, tests.key_bundle('key-ws-noacct'), null, 'dev-a')->>'workspaceId'),
  'ws-noacct',
  'bootstrap_workspace without account succeeds'
);
select is(
  (select count(*)::int from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-noacct' and last_cursor = 0),
  1,
  'workspace-only bootstrap creates one workspace cursor at 0'
);
select is(
  (select count(*)::int from public.sync_cursors where scope_id = 'ws-noacct'),
  1,
  'workspace-only bootstrap creates no account cursor'
);
select is(
  (select count(*)::int from public.data_keys where workspace_id = 'ws-noacct' and scope = 'workspace' and key_version = 1),
  1,
  'workspace-only bootstrap creates workspace data key'
);
select is(
  (select count(*)::int from public.wrapped_data_keys wdk join public.data_keys k on k.id = wdk.data_key_id
   where k.workspace_id = 'ws-noacct' and wdk.recipient_user_id = '11111111-1111-1111-1111-111111111111'),
  1,
  'workspace-only bootstrap wraps key for caller'
);
select is(
  (select count(*)::int from public.workspace_memberships where workspace_id = 'ws-noacct' and user_id = '11111111-1111-1111-1111-111111111111' and role = 'owner' and status = 'active'),
  1,
  'workspace bootstrap creates active owner membership'
);

select is(
  (select public.bootstrap_workspace('ws-acct2', 'acct2', tests.key_bundle('key-ws-acct2', 2), tests.key_bundle('key-acct2', 5), 'dev-a')->>'accountId'),
  'acct2',
  'bootstrap_workspace with account succeeds'
);
select is(
  (select count(*)::int from public.sync_cursors where scope_id in ('ws-acct2', 'acct2')),
  2,
  'workspace+account bootstrap creates two separate cursor rows'
);
select is(
  (select count(*)::int from public.sync_cursors where scope = 'workspace' and scope_id = 'ws-acct2' and workspace_id = 'ws-acct2' and account_id is null and last_cursor = 0),
  1,
  'workspace scope cursor is routed to workspace only'
);
select is(
  (select count(*)::int from public.sync_cursors where scope = 'account' and scope_id = 'acct2' and account_id = 'acct2' and workspace_id is null and last_cursor = 0),
  1,
  'account scope cursor is routed to account only (no workspace tie)'
);
select is(
  (select count(*)::int from public.data_keys where scope = 'workspace' and workspace_id = 'ws-acct2' and account_id is null and key_version = 2 and status = 'active'),
  1,
  'workspace data key stored with workspace route and supplied version'
);
select is(
  (select count(*)::int from public.data_keys where scope = 'account' and account_id = 'acct2' and workspace_id is null and key_version = 5 and status = 'active'),
  1,
  'account data key stored with account-only route and supplied version'
);
select is(
  (select count(*)::int from public.financial_accounts where id = 'acct2' and owner_user_id = '11111111-1111-1111-1111-111111111111' and status = 'active'),
  1,
  'owned financial account inserted without workspace tie'
);
select is(
  (select wrap from public.wrapped_data_keys where data_key_id = 'key-ws-acct2' and recipient_user_id = '11111111-1111-1111-1111-111111111111'),
  tests.data_key_wrap(),
  'workspace data-key wrap stored exactly'
);
select is(
  (select count(*)::int from public.wrapped_data_keys wdk join public.data_keys k on k.id = wdk.data_key_id
   where k.workspace_id = 'ws-acct2' or k.account_id = 'acct2'),
  2,
  'both data keys have owner wraps addressed to caller'
);

reset role;
select tests.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.workspaces where id in ('ws-noacct', 'ws-acct2')), 0, 'B cannot see newly bootstrapped A workspaces');
select is((select count(*)::int from public.financial_accounts where id = 'acct2'), 0, 'B cannot see newly bootstrapped A account');
select is((select count(*)::int from public.data_keys where id in ('key-ws-noacct', 'key-ws-acct2', 'key-acct2')), 0, 'B cannot see newly bootstrapped A data keys');
select is((select count(*)::int from public.wrapped_data_keys where data_key_id in ('key-ws-noacct', 'key-ws-acct2', 'key-acct2')), 0, 'B cannot see newly bootstrapped A wraps');
select is((select count(*)::int from public.sync_cursors where scope_id in ('ws-noacct', 'ws-acct2', 'acct2')), 0, 'B cannot see newly bootstrapped A cursors');

select * from finish();
rollback;
