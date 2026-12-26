-- Item 4 hardening follow-up migration.
-- Do not edit the earlier applied migrations; this migration adds:
--   * nonblank bounded ID validation,
--   * PBKDF2 iteration bounds (100,000..2,000,000) for password wraps,
--   * schemaVersion = 1 enforcement in the append RPC and table constraint.

create or replace function private.is_valid_id(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is not null
    and char_length(p_value) between 1 and 128
    and p_value ~ '[^[:space:]]';
$$;

create or replace function private.jsonb_int_between(p_value jsonb, p_min int, p_max int)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null or jsonb_typeof(p_value) <> 'number' then false
    else (
      (p_value #>> '{}') ~ '^[1-9][0-9]{0,9}$'
      and (p_value #>> '{}')::bigint between p_min and p_max
    )
  end;
$$;

revoke all on function private.jsonb_int_between(jsonb, int, int) from public, anon, authenticated;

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
    and private.jsonb_int_between(p_wrap->'kdf'->'iterations', 100000, 2000000)
    and private.is_strict_base64url(p_wrap->'kdf'->>'salt', 16, 1024)
    and private.is_b64url_exact(p_wrap->>'nonce', 16)
    and private.is_strict_base64url(p_wrap->>'ciphertext', 1, 4096)
    and private.is_b64url_exact(p_wrap->>'authTag', 22);
$$;

alter table public.encrypted_records
  drop constraint encrypted_records_schema_version_check;

alter table public.encrypted_records
  add constraint encrypted_records_schema_version_check check (schema_version = 1);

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
  if p_schema_version is distinct from 1 then
    raise exception 'unsupported_schema_version' using errcode = '22023';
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
