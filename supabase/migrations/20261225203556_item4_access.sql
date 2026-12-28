-- Item 4 Phase 1: least-privilege grants, RLS, authorization helpers, and write/read RPCs.
--
-- SQLSTATE conventions (mapped to safe HTTP codes by the API layer):
--   22023 invalid input / shape / route / key version
--   28000 missing authenticated user
--   42501 forbidden / inactive device
--   P0002 missing or inaccessible scope/resource
--   23505 conflict (unique, idempotency divergence, rewrap revision)

create schema if not exists private;

revoke all on schema private from public;
revoke all on schema private from anon;
revoke all on schema private from authenticated;

-- ---------------------------------------------------------------------------
-- Validation helpers (private, pure; called by security-definer RPCs and the
-- security-invoker read RPC).
-- ---------------------------------------------------------------------------

create or replace function private.is_valid_id(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is not null and char_length(p_value) between 1 and 128;
$$;

-- Unpadded base64url canonicality: the final character may only carry zero pad bits.
create or replace function private.has_canonical_pad_bits(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case char_length(p_value) % 4
    when 0 then true
    when 2 then right(p_value, 1) in ('A', 'Q', 'g', 'w')
    when 3 then right(p_value, 1) in ('A', 'E', 'I', 'M', 'Q', 'U', 'Y', 'c', 'g', 'k', 'o', 's', 'w', '0', '4', '8')
    else false
  end;
$$;

create or replace function private.is_strict_base64url(p_value text, p_min_bytes int, p_max_bytes int)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is not null
    and p_value ~ '^[A-Za-z0-9_-]+$'
    and (char_length(p_value) % 4) <> 1
    and private.has_canonical_pad_bits(p_value)
    and ((char_length(p_value) * 3) / 4) between p_min_bytes and p_max_bytes;
$$;

create or replace function private.is_b64url_exact(p_value text, p_chars int)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is not null
    and char_length(p_value) = p_chars
    and p_value ~ '^[A-Za-z0-9_-]+$'
    and private.has_canonical_pad_bits(p_value);
$$;

create or replace function private.jsonb_exact_keys(p_value jsonb, p_keys text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null or jsonb_typeof(p_value) <> 'object' then false
    else (
      (select count(*) from jsonb_object_keys(p_value)) = cardinality(p_keys)
      and p_value ?& p_keys
    )
  end;
$$;

create or replace function private.jsonb_positive_int(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null or jsonb_typeof(p_value) <> 'number' then false
    else (
      (p_value #>> '{}') ~ '^[1-9][0-9]{0,9}$'
      and (p_value #>> '{}')::bigint <= 2147483647
    )
  end;
$$;

create or replace function private.is_password_wrap(p_wrap jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.jsonb_exact_keys(
      p_wrap,
      array['wrapVersion', 'algorithmId', 'keyVersion', 'kdf', 'nonce', 'ciphertext', 'authTag']
    )
    and p_wrap->'wrapVersion' = '1'::jsonb
    and p_wrap->>'algorithmId' = 'AES-256-GCM'
    and private.jsonb_positive_int(p_wrap->'keyVersion')
    and private.jsonb_exact_keys(
      p_wrap->'kdf',
      array['name', 'hash', 'iterations', 'salt']
    )
    and p_wrap->'kdf'->>'name' = 'PBKDF2'
    and p_wrap->'kdf'->>'hash' = 'SHA-256'
    and private.jsonb_positive_int(p_wrap->'kdf'->'iterations')
    and private.is_strict_base64url(p_wrap->'kdf'->>'salt', 16, 1024)
    and private.is_b64url_exact(p_wrap->>'nonce', 16)
    and private.is_strict_base64url(p_wrap->>'ciphertext', 1, 4096)
    and private.is_b64url_exact(p_wrap->>'authTag', 22);
$$;

create or replace function private.is_recovery_wrap(p_wrap jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.jsonb_exact_keys(
      p_wrap,
      array['wrapVersion', 'algorithmId', 'keyVersion', 'nonce', 'ciphertext', 'authTag']
    )
    and p_wrap->'wrapVersion' = '1'::jsonb
    and p_wrap->>'algorithmId' = 'AES-256-GCM'
    and private.jsonb_positive_int(p_wrap->'keyVersion')
    and private.is_b64url_exact(p_wrap->>'nonce', 16)
    and private.is_strict_base64url(p_wrap->>'ciphertext', 1, 4096)
    and private.is_b64url_exact(p_wrap->>'authTag', 22);
$$;

create or replace function private.is_data_key_wrap(p_wrap jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.jsonb_exact_keys(
      p_wrap,
      array['wrapVersion', 'algorithmId', 'ephemeralPublicKey', 'salt', 'nonce', 'ciphertext', 'authTag']
    )
    and p_wrap->'wrapVersion' = '1'::jsonb
    and p_wrap->>'algorithmId' = 'ECDH-P256+HKDF-SHA256+AES-256-GCM'
    and private.is_b64url_exact(p_wrap->>'ephemeralPublicKey', 87)
    and private.is_strict_base64url(p_wrap->>'salt', 16, 1024)
    and private.is_b64url_exact(p_wrap->>'nonce', 16)
    and private.is_strict_base64url(p_wrap->>'ciphertext', 1, 4096)
    and private.is_b64url_exact(p_wrap->>'authTag', 22);
$$;

create or replace function private.is_data_key_bundle(p_bundle jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.jsonb_exact_keys(p_bundle, array['dataKeyId', 'keyVersion', 'wrap'])
    and private.is_valid_id(p_bundle->>'dataKeyId')
    and private.jsonb_positive_int(p_bundle->'keyVersion')
    and private.is_data_key_wrap(p_bundle->'wrap');
$$;

-- ---------------------------------------------------------------------------
-- Authorization helpers (private, fixed-query, stable, security definer).
-- They take only row IDs and derive the user from auth.uid().
-- ---------------------------------------------------------------------------

create or replace function private.is_active_workspace_member(p_workspace_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_memberships m
    where m.workspace_id = p_workspace_id
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

create or replace function private.is_workspace_owner(p_workspace_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspaces w
    where w.id = p_workspace_id
      and w.owner_user_id = auth.uid()
  );
$$;

create or replace function private.is_workspace_owner_member(p_workspace_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspaces w
    join public.workspace_memberships m on m.workspace_id = w.id
    where w.id = p_workspace_id
      and w.owner_user_id = auth.uid()
      and m.user_id = auth.uid()
      and m.role = 'owner'
      and m.status = 'active'
  );
$$;

create or replace function private.owns_account(p_account_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.financial_accounts a
    where a.id = p_account_id
      and a.owner_user_id = auth.uid()
  );
$$;

create or replace function private.has_active_account_share(p_account_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.account_shares s
    join public.workspace_memberships m on m.workspace_id = s.workspace_id
    where s.account_id = p_account_id
      and s.status = 'active'
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

create or replace function private.can_read_account(p_account_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.owns_account(p_account_id) or private.has_active_account_share(p_account_id);
$$;

create or replace function private.is_active_device(p_device_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.devices d
    where d.device_id = p_device_id
      and d.user_id = auth.uid()
      and d.revoked_at is null
  );
$$;

revoke all on function private.is_valid_id(text) from public, anon, authenticated;
revoke all on function private.has_canonical_pad_bits(text) from public, anon, authenticated;
revoke all on function private.is_strict_base64url(text, int, int) from public, anon, authenticated;
revoke all on function private.is_b64url_exact(text, int) from public, anon, authenticated;
revoke all on function private.jsonb_exact_keys(jsonb, text[]) from public, anon, authenticated;
revoke all on function private.jsonb_positive_int(jsonb) from public, anon, authenticated;
revoke all on function private.is_password_wrap(jsonb) from public, anon, authenticated;
revoke all on function private.is_recovery_wrap(jsonb) from public, anon, authenticated;
revoke all on function private.is_data_key_wrap(jsonb) from public, anon, authenticated;
revoke all on function private.is_data_key_bundle(jsonb) from public, anon, authenticated;

revoke all on function private.is_active_workspace_member(text) from public, anon;
revoke all on function private.is_workspace_owner(text) from public, anon;
revoke all on function private.is_workspace_owner_member(text) from public, anon;
revoke all on function private.owns_account(text) from public, anon;
revoke all on function private.has_active_account_share(text) from public, anon;
revoke all on function private.can_read_account(text) from public, anon;
revoke all on function private.is_active_device(text) from public, anon;

grant usage on schema private to authenticated;
grant execute on function private.is_valid_id(text) to authenticated;
grant execute on function private.is_active_workspace_member(text) to authenticated;
grant execute on function private.is_workspace_owner(text) to authenticated;
grant execute on function private.is_workspace_owner_member(text) to authenticated;
grant execute on function private.owns_account(text) to authenticated;
grant execute on function private.has_active_account_share(text) to authenticated;
grant execute on function private.can_read_account(text) to authenticated;
grant execute on function private.is_active_device(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Table privileges: RLS on every table, SELECT only for authenticated.
-- Direct table writes are revoked from anon and authenticated; mutations go
-- through the closed set of RPCs below.
-- ---------------------------------------------------------------------------

alter table public.workspaces enable row level security;
alter table public.workspace_memberships enable row level security;
alter table public.financial_accounts enable row level security;
alter table public.account_shares enable row level security;
alter table public.user_identity_keys enable row level security;
alter table public.devices enable row level security;
alter table public.data_keys enable row level security;
alter table public.wrapped_data_keys enable row level security;
alter table public.sync_cursors enable row level security;
alter table public.encrypted_records enable row level security;

revoke all on table public.workspaces from public, anon, authenticated;
revoke all on table public.workspace_memberships from public, anon, authenticated;
revoke all on table public.financial_accounts from public, anon, authenticated;
revoke all on table public.account_shares from public, anon, authenticated;
revoke all on table public.user_identity_keys from public, anon, authenticated;
revoke all on table public.devices from public, anon, authenticated;
revoke all on table public.data_keys from public, anon, authenticated;
revoke all on table public.wrapped_data_keys from public, anon, authenticated;
revoke all on table public.sync_cursors from public, anon, authenticated;
revoke all on table public.encrypted_records from public, anon, authenticated;

grant select on table public.workspaces to authenticated;
grant select on table public.workspace_memberships to authenticated;
grant select on table public.financial_accounts to authenticated;
grant select on table public.account_shares to authenticated;
grant select on table public.user_identity_keys to authenticated;
grant select on table public.devices to authenticated;
grant select on table public.data_keys to authenticated;
grant select on table public.wrapped_data_keys to authenticated;
grant select on table public.sync_cursors to authenticated;
grant select on table public.encrypted_records to authenticated;

-- ---------------------------------------------------------------------------
-- RLS policies (SELECT only; writes are RPC-only).
-- ---------------------------------------------------------------------------

create policy workspaces_select
  on public.workspaces for select to authenticated
  using (owner_user_id = auth.uid() or private.is_active_workspace_member(id));

create policy workspace_memberships_select
  on public.workspace_memberships for select to authenticated
  using (user_id = auth.uid() or private.is_workspace_owner(workspace_id));

create policy financial_accounts_select
  on public.financial_accounts for select to authenticated
  using (private.can_read_account(id));

create policy account_shares_select
  on public.account_shares for select to authenticated
  using (private.owns_account(account_id) or private.is_active_workspace_member(workspace_id));

create policy user_identity_keys_select
  on public.user_identity_keys for select to authenticated
  using (user_id = auth.uid());

create policy devices_select
  on public.devices for select to authenticated
  using (user_id = auth.uid());

create policy data_keys_select
  on public.data_keys for select to authenticated
  using (
    (scope = 'workspace' and private.is_active_workspace_member(workspace_id))
    or (scope = 'account' and private.can_read_account(account_id))
  );

create policy wrapped_data_keys_select
  on public.wrapped_data_keys for select to authenticated
  using (
    recipient_user_id = auth.uid()
    and exists (
      select 1
      from public.data_keys k
      where k.id = wrapped_data_keys.data_key_id
    )
  );

create policy sync_cursors_select
  on public.sync_cursors for select to authenticated
  using (
    (scope = 'workspace' and private.is_active_workspace_member(scope_id))
    or (scope = 'account' and private.can_read_account(scope_id))
  );

create policy encrypted_records_select
  on public.encrypted_records for select to authenticated
  using (
    (scope = 'workspace' and private.is_active_workspace_member(scope_id))
    or (scope = 'account' and private.can_read_account(scope_id))
  );

-- ---------------------------------------------------------------------------
-- Write RPCs (public, narrowly scoped security definer, no dynamic SQL,
-- schema-qualified names, pinned empty search_path).
-- ---------------------------------------------------------------------------

create or replace function public.bootstrap_identity(
  p_identity_public_key text,
  p_key_version int,
  p_password_wrap jsonb,
  p_recovery_wrap jsonb,
  p_device_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if not private.is_valid_id(p_device_id) then
    raise exception 'invalid_device' using errcode = '22023';
  end if;
  if not private.is_b64url_exact(p_identity_public_key, 87) then
    raise exception 'invalid_identity_public_key' using errcode = '22023';
  end if;
  if p_key_version is null or p_key_version < 1 then
    raise exception 'invalid_key_version' using errcode = '22023';
  end if;
  if not private.is_password_wrap(p_password_wrap) or not private.is_recovery_wrap(p_recovery_wrap) then
    raise exception 'invalid_wrap' using errcode = '22023';
  end if;
  if (p_password_wrap->>'keyVersion')::int <> p_key_version
     or (p_recovery_wrap->>'keyVersion')::int <> p_key_version then
    raise exception 'wrap_key_version_mismatch' using errcode = '22023';
  end if;
  if exists (select 1 from public.user_identity_keys k where k.user_id = v_user) then
    raise exception 'identity_exists' using errcode = '23505';
  end if;

  insert into public.user_identity_keys (
    user_id, identity_public_key, key_version, password_wrap, recovery_wrap,
    revision, created_at, updated_at
  ) values (
    v_user, p_identity_public_key, p_key_version, p_password_wrap, p_recovery_wrap,
    1, v_now, v_now
  );
  insert into public.devices (device_id, user_id, created_at, last_seen_at)
  values (p_device_id, v_user, v_now, v_now);

  return jsonb_build_object(
    'identityPublicKey', p_identity_public_key,
    'keyVersion', p_key_version,
    'revision', 1
  );
end;
$$;

create or replace function public.register_device(p_device_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if not private.is_valid_id(p_device_id) then
    raise exception 'invalid_device' using errcode = '22023';
  end if;

  -- Plain insert: existing device IDs (including revoked ones) are a conflict
  -- so a revoked device ID cannot be resurrected by re-registration.
  insert into public.devices (device_id, user_id, created_at, last_seen_at)
  values (p_device_id, v_user, v_now, v_now);

  return jsonb_build_object('deviceId', p_device_id);
end;
$$;

create or replace function public.revoke_device(
  p_acting_device_id text,
  p_device_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_revoked_at timestamptz;
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  -- The acting device must be active inside this transaction (closes the
  -- header-check race); revoking the acting/current/last device is allowed.
  if not private.is_valid_id(p_acting_device_id) or not private.is_active_device(p_acting_device_id) then
    raise exception 'inactive_device' using errcode = '42501';
  end if;
  if not private.is_valid_id(p_device_id) then
    raise exception 'invalid_device' using errcode = '22023';
  end if;

  update public.devices d
  set revoked_at = coalesce(d.revoked_at, v_now)
  where d.device_id = p_device_id
    and d.user_id = v_user
  returning d.revoked_at into v_revoked_at;

  if not found then
    raise exception 'device_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('deviceId', p_device_id, 'revokedAt', v_revoked_at);
end;
$$;

create or replace function public.rewrap_identity_password(
  p_expected_revision bigint,
  p_password_wrap jsonb,
  p_device_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.user_identity_keys%rowtype;
  v_revision bigint;
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if not private.is_valid_id(p_device_id) or not private.is_active_device(p_device_id) then
    raise exception 'inactive_device' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'invalid_revision' using errcode = '22023';
  end if;
  if not private.is_password_wrap(p_password_wrap) then
    raise exception 'invalid_wrap' using errcode = '22023';
  end if;

  select * into v_row
  from public.user_identity_keys k
  where k.user_id = v_user
  for update;
  if not found then
    raise exception 'identity_not_found' using errcode = 'P0002';
  end if;
  if (p_password_wrap->>'keyVersion')::int <> v_row.key_version then
    raise exception 'wrap_key_version_mismatch' using errcode = '22023';
  end if;
  if v_row.revision <> p_expected_revision then
    raise exception 'revision_conflict' using errcode = '23505';
  end if;

  v_revision := v_row.revision + 1;
  update public.user_identity_keys k
  set password_wrap = p_password_wrap,
      revision = v_revision,
      updated_at = v_now
  where k.user_id = v_user;

  return jsonb_build_object('keyVersion', v_row.key_version, 'revision', v_revision);
end;
$$;

create or replace function public.bootstrap_workspace(
  p_workspace_id text,
  p_account_id text,
  p_workspace_key jsonb,
  p_account_key jsonb,
  p_device_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_workspace_key_id text;
  v_workspace_key_version int;
  v_account_key_id text;
  v_account_key_version int;
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if not private.is_valid_id(p_device_id) or not private.is_active_device(p_device_id) then
    raise exception 'inactive_device' using errcode = '42501';
  end if;
  if not private.is_valid_id(p_workspace_id) then
    raise exception 'invalid_workspace' using errcode = '22023';
  end if;
  if not private.is_data_key_bundle(p_workspace_key) then
    raise exception 'invalid_workspace_key' using errcode = '22023';
  end if;
  if (p_account_id is null) <> (p_account_key is null) then
    raise exception 'invalid_account_key_pair' using errcode = '22023';
  end if;
  if p_account_id is not null then
    if not private.is_valid_id(p_account_id) then
      raise exception 'invalid_account' using errcode = '22023';
    end if;
    if not private.is_data_key_bundle(p_account_key) then
      raise exception 'invalid_account_key' using errcode = '22023';
    end if;
    if p_workspace_key->>'dataKeyId' = p_account_key->>'dataKeyId' then
      raise exception 'duplicate_data_key_id' using errcode = '22023';
    end if;
  end if;

  if exists (select 1 from public.workspaces w where w.id = p_workspace_id) then
    raise exception 'workspace_exists' using errcode = '23505';
  end if;
  if p_account_id is not null
     and exists (select 1 from public.financial_accounts a where a.id = p_account_id) then
    raise exception 'account_exists' using errcode = '23505';
  end if;

  v_workspace_key_id := p_workspace_key->>'dataKeyId';
  v_workspace_key_version := (p_workspace_key->>'keyVersion')::int;

  insert into public.workspaces (id, owner_user_id, created_at)
  values (p_workspace_id, v_user, v_now);

  insert into public.workspace_memberships (workspace_id, user_id, role, status, created_at)
  values (p_workspace_id, v_user, 'owner', 'active', v_now);

  insert into public.sync_cursors (scope, scope_id, workspace_id, account_id, last_cursor)
  values ('workspace', p_workspace_id, p_workspace_id, null, 0);

  insert into public.data_keys (id, scope, workspace_id, account_id, key_version, status, created_by, created_at)
  values (v_workspace_key_id, 'workspace', p_workspace_id, null, v_workspace_key_version, 'active', v_user, v_now);

  insert into public.wrapped_data_keys (data_key_id, recipient_user_id, wrap, created_at)
  values (v_workspace_key_id, v_user, p_workspace_key->'wrap', v_now);

  if p_account_id is not null then
    v_account_key_id := p_account_key->>'dataKeyId';
    v_account_key_version := (p_account_key->>'keyVersion')::int;

    insert into public.financial_accounts (id, owner_user_id, status, created_at)
    values (p_account_id, v_user, 'active', v_now);

    insert into public.sync_cursors (scope, scope_id, workspace_id, account_id, last_cursor)
    values ('account', p_account_id, null, p_account_id, 0);

    insert into public.data_keys (id, scope, workspace_id, account_id, key_version, status, created_by, created_at)
    values (v_account_key_id, 'account', null, p_account_id, v_account_key_version, 'active', v_user, v_now);

    insert into public.wrapped_data_keys (data_key_id, recipient_user_id, wrap, created_at)
    values (v_account_key_id, v_user, p_account_key->'wrap', v_now);
  end if;

  return jsonb_build_object('workspaceId', p_workspace_id, 'accountId', p_account_id);
end;
$$;

create or replace function public.append_encrypted_record(
  p_envelope_version int,
  p_schema_version int,
  p_record_kind text,
  p_record_id text,
  p_key_scope text,
  p_scope_id text,
  p_algorithm_id text,
  p_key_version int,
  p_nonce text,
  p_ciphertext text,
  p_auth_tag text,
  p_mutation_id text,
  p_local_revision int,
  p_device_id text
) returns table (
  record_id text,
  server_revision int,
  server_cursor text,
  replayed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_last_cursor bigint;
  v_next_cursor bigint;
  v_existing public.encrypted_records%rowtype;
  v_workspace_id text;
  v_account_id text;
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if not private.is_valid_id(p_device_id) or not private.is_active_device(p_device_id) then
    raise exception 'inactive_device' using errcode = '42501';
  end if;

  if p_envelope_version is distinct from 1 then
    raise exception 'unsupported_envelope_version' using errcode = '22023';
  end if;
  if p_schema_version is null or p_schema_version < 1 then
    raise exception 'invalid_schema_version' using errcode = '22023';
  end if;
  if p_record_kind is null or p_record_kind not in ('workspace', 'financial-account', 'ledger-entry') then
    raise exception 'invalid_record_kind' using errcode = '22023';
  end if;
  if not private.is_valid_id(p_record_id) then
    raise exception 'invalid_record_id' using errcode = '22023';
  end if;
  if p_key_scope is null or p_key_scope not in ('workspace', 'account') then
    raise exception 'invalid_key_scope' using errcode = '22023';
  end if;
  if not private.is_valid_id(p_scope_id) then
    raise exception 'invalid_scope_id' using errcode = '22023';
  end if;
  if p_algorithm_id is distinct from 'AES-256-GCM' then
    raise exception 'unsupported_algorithm' using errcode = '22023';
  end if;
  if p_key_version is null or p_key_version < 1 then
    raise exception 'invalid_key_version' using errcode = '22023';
  end if;
  if not private.is_b64url_exact(p_nonce, 16) then
    raise exception 'invalid_nonce' using errcode = '22023';
  end if;
  if not private.is_strict_base64url(p_ciphertext, 1, 131072) then
    raise exception 'invalid_ciphertext' using errcode = '22023';
  end if;
  if not private.is_b64url_exact(p_auth_tag, 22) then
    raise exception 'invalid_auth_tag' using errcode = '22023';
  end if;
  if not private.is_valid_id(p_mutation_id) then
    raise exception 'invalid_mutation_id' using errcode = '22023';
  end if;
  if p_local_revision is null or p_local_revision < 1 then
    raise exception 'invalid_local_revision' using errcode = '22023';
  end if;

  if p_key_scope = 'workspace' then
    if p_record_kind <> 'workspace' then
      raise exception 'scope_kind_mismatch' using errcode = '22023';
    end if;
    if not private.is_workspace_owner_member(p_scope_id) then
      if private.is_active_workspace_member(p_scope_id) then
        raise exception 'forbidden' using errcode = '42501';
      else
        raise exception 'not_found' using errcode = 'P0002';
      end if;
    end if;
    if not exists (
      select 1 from public.data_keys k
      where k.scope = 'workspace'
        and k.workspace_id = p_scope_id
        and k.key_version = p_key_version
        and k.status = 'active'
    ) then
      raise exception 'invalid_key_version' using errcode = '22023';
    end if;
    v_workspace_id := p_scope_id;
    v_account_id := null;
  else
    if p_record_kind not in ('financial-account', 'ledger-entry') then
      raise exception 'scope_kind_mismatch' using errcode = '22023';
    end if;
    if not private.owns_account(p_scope_id) then
      if private.can_read_account(p_scope_id) then
        raise exception 'forbidden' using errcode = '42501';
      else
        raise exception 'not_found' using errcode = 'P0002';
      end if;
    end if;
    if not exists (
      select 1 from public.data_keys k
      where k.scope = 'account'
        and k.account_id = p_scope_id
        and k.key_version = p_key_version
        and k.status = 'active'
    ) then
      raise exception 'invalid_key_version' using errcode = '22023';
    end if;
    v_workspace_id := null;
    v_account_id := p_scope_id;
  end if;

  -- Lock the scope's cursor row: serializes same-scope commits and makes
  -- commit order match cursor order. Account scope never touches a workspace cursor.
  select c.last_cursor into v_last_cursor
  from public.sync_cursors c
  where c.scope = p_key_scope
    and c.scope_id = p_scope_id
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Idempotency by (actor, mutation_id). Same payload replays the original ack.
  select * into v_existing
  from public.encrypted_records e
  where e.actor_user_id = v_user
    and e.mutation_id = p_mutation_id;
  if found then
    if v_existing.envelope_version = p_envelope_version
       and v_existing.schema_version = p_schema_version
       and v_existing.record_kind = p_record_kind
       and v_existing.record_id = p_record_id
       and v_existing.key_scope = p_key_scope
       and v_existing.scope_id = p_scope_id
       and v_existing.crypto_algorithm_id = p_algorithm_id
       and v_existing.crypto_key_version = p_key_version
       and v_existing.crypto_nonce = p_nonce
       and v_existing.crypto_ciphertext = p_ciphertext
       and v_existing.crypto_auth_tag = p_auth_tag
       and v_existing.local_revision = p_local_revision then
      return query
      select v_existing.record_id, v_existing.server_revision, v_existing.server_cursor::text, true;
      return;
    else
      raise exception 'mutation_conflict' using errcode = '23505';
    end if;
  end if;

  -- Globally unique record IDs: reuse (same or other actor/scope) is a generic conflict.
  if exists (select 1 from public.encrypted_records e where e.record_id = p_record_id) then
    raise exception 'record_conflict' using errcode = '23505';
  end if;

  v_next_cursor := v_last_cursor + 1;

  update public.sync_cursors c
  set last_cursor = v_next_cursor
  where c.scope = p_key_scope
    and c.scope_id = p_scope_id;

  insert into public.encrypted_records (
    record_id, actor_user_id, scope, scope_id, workspace_id, account_id, key_scope,
    mutation_id, envelope_version, schema_version, record_kind,
    crypto_algorithm_id, crypto_key_version, crypto_nonce, crypto_ciphertext, crypto_auth_tag,
    local_revision, server_revision, server_cursor, created_at
  ) values (
    p_record_id, v_user, p_key_scope, p_scope_id, v_workspace_id, v_account_id, p_key_scope,
    p_mutation_id, p_envelope_version, p_schema_version, p_record_kind,
    p_algorithm_id, p_key_version, p_nonce, p_ciphertext, p_auth_tag,
    p_local_revision, 1, v_next_cursor, v_now
  );

  return query select p_record_id, 1, v_next_cursor::text, false;
end;
$$;

create or replace function public.list_encrypted_records(
  p_scope text,
  p_scope_id text,
  p_after_cursor text,
  p_limit int
) returns table (
  record_id text,
  envelope_version int,
  schema_version int,
  record_kind text,
  key_scope text,
  scope_id text,
  workspace_id text,
  account_id text,
  crypto_algorithm_id text,
  crypto_key_version int,
  crypto_nonce text,
  crypto_ciphertext text,
  crypto_auth_tag text,
  mutation_id text,
  local_revision int,
  server_revision int,
  server_cursor text,
  created_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_after bigint;
begin
  if v_user is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if p_scope is null or p_scope not in ('workspace', 'account') then
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if not private.is_valid_id(p_scope_id) then
    raise exception 'invalid_scope_id' using errcode = '22023';
  end if;
  -- 101 is allowed internally so the API (public cap 100) can fetch limit+1
  -- to compute hasMore; the API enforces the public 1..100 range.
  if p_limit is null or p_limit < 1 or p_limit > 101 then
    raise exception 'invalid_limit' using errcode = '22023';
  end if;
  if p_after_cursor is null then
    v_after := 0;
  else
    if p_after_cursor !~ '^[0-9]{1,19}$' then
      raise exception 'invalid_cursor' using errcode = '22023';
    end if;
    if p_after_cursor::numeric > 9223372036854775807 then
      raise exception 'invalid_cursor' using errcode = '22023';
    end if;
    v_after := p_after_cursor::bigint;
  end if;

  -- RLS-filtered visibility: inaccessible and missing scopes are indistinguishable.
  if not exists (
    select 1 from public.sync_cursors c
    where c.scope = p_scope and c.scope_id = p_scope_id
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return query
  select
    e.record_id,
    e.envelope_version,
    e.schema_version,
    e.record_kind,
    e.key_scope,
    e.scope_id,
    e.workspace_id,
    e.account_id,
    e.crypto_algorithm_id,
    e.crypto_key_version,
    e.crypto_nonce,
    e.crypto_ciphertext,
    e.crypto_auth_tag,
    e.mutation_id,
    e.local_revision,
    e.server_revision,
    e.server_cursor::text,
    e.created_at
  from public.encrypted_records e
  where e.scope = p_scope
    and e.scope_id = p_scope_id
    and e.server_cursor > v_after
  order by e.server_cursor asc
  limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC execute grants: closed set, authenticated only.
-- ---------------------------------------------------------------------------

revoke all on function public.bootstrap_identity(text, int, jsonb, jsonb, text) from public, anon;
revoke all on function public.register_device(text) from public, anon;
revoke all on function public.revoke_device(text, text) from public, anon;
revoke all on function public.rewrap_identity_password(bigint, jsonb, text) from public, anon;
revoke all on function public.bootstrap_workspace(text, text, jsonb, jsonb, text) from public, anon;
revoke all on function public.append_encrypted_record(int, int, text, text, text, text, text, int, text, text, text, text, int, text) from public, anon;
revoke all on function public.list_encrypted_records(text, text, text, int) from public, anon;

grant execute on function public.bootstrap_identity(text, int, jsonb, jsonb, text) to authenticated;
grant execute on function public.register_device(text) to authenticated;
grant execute on function public.revoke_device(text, text) to authenticated;
grant execute on function public.rewrap_identity_password(bigint, jsonb, text) to authenticated;
grant execute on function public.bootstrap_workspace(text, text, jsonb, jsonb, text) to authenticated;
grant execute on function public.append_encrypted_record(int, int, text, text, text, text, text, int, text, text, text, text, int, text) to authenticated;
grant execute on function public.list_encrypted_records(text, text, text, int) to authenticated;
