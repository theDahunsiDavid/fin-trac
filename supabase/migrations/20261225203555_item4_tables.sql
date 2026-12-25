-- Item 4 Phase 1: authoritative metadata tables.
-- Identifiers are opaque text, length-bounded 1..128 unless noted.
-- No plaintext financial data (amount/date/currency/description/etc.) is stored here.

create table public.workspaces (
  id text primary key,
  owner_user_id uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  constraint workspaces_id_length check (char_length(id) between 1 and 128)
);

create table public.workspace_memberships (
  workspace_id text not null references public.workspaces (id),
  user_id uuid not null references auth.users (id),
  role text not null,
  status text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (workspace_id, user_id),
  constraint workspace_memberships_role_check check (role in ('owner', 'member')),
  constraint workspace_memberships_status_check check (status in ('active', 'revoked'))
);

create table public.financial_accounts (
  id text primary key,
  owner_user_id uuid not null references auth.users (id),
  status text not null default 'active',
  created_at timestamptz not null default now(),
  constraint financial_accounts_id_length check (char_length(id) between 1 and 128),
  constraint financial_accounts_status_check check (status in ('active', 'closed'))
);

create table public.account_shares (
  account_id text not null references public.financial_accounts (id),
  workspace_id text not null references public.workspaces (id),
  shared_by_user_id uuid not null references auth.users (id),
  status text not null default 'active',
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (account_id, workspace_id),
  constraint account_shares_status_check check (status in ('active', 'revoked'))
);

create table public.user_identity_keys (
  user_id uuid primary key references auth.users (id),
  identity_public_key text not null,
  key_version int not null,
  password_wrap jsonb not null,
  recovery_wrap jsonb not null,
  revision bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_identity_keys_public_key_length check (char_length(identity_public_key) between 1 and 256),
  constraint user_identity_keys_key_version_check check (key_version > 0),
  constraint user_identity_keys_revision_check check (revision >= 1),
  constraint user_identity_keys_password_wrap_object check (jsonb_typeof(password_wrap) = 'object'),
  constraint user_identity_keys_recovery_wrap_object check (jsonb_typeof(recovery_wrap) = 'object')
);

create table public.devices (
  device_id text primary key,
  user_id uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint devices_id_length check (char_length(device_id) between 1 and 128)
);

create table public.data_keys (
  id text primary key,
  scope text not null,
  workspace_id text references public.workspaces (id),
  account_id text references public.financial_accounts (id),
  key_version int not null,
  status text not null default 'active',
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  constraint data_keys_id_length check (char_length(id) between 1 and 128),
  constraint data_keys_scope_check check (scope in ('workspace', 'account')),
  constraint data_keys_route_check check (
    (scope = 'workspace' and workspace_id is not null and account_id is null)
    or (scope = 'account' and account_id is not null and workspace_id is null)
  ),
  constraint data_keys_key_version_check check (key_version > 0),
  constraint data_keys_status_check check (status in ('active', 'retired'))
);

create unique index data_keys_workspace_version_uidx
  on public.data_keys (workspace_id, key_version)
  where scope = 'workspace';

create unique index data_keys_account_version_uidx
  on public.data_keys (account_id, key_version)
  where scope = 'account';

create table public.wrapped_data_keys (
  data_key_id text not null references public.data_keys (id),
  recipient_user_id uuid not null references auth.users (id),
  wrap jsonb not null,
  created_at timestamptz not null default now(),
  primary key (data_key_id, recipient_user_id),
  constraint wrapped_data_keys_wrap_object check (jsonb_typeof(wrap) = 'object')
);

create table public.sync_cursors (
  scope text not null,
  scope_id text not null,
  workspace_id text references public.workspaces (id),
  account_id text references public.financial_accounts (id),
  last_cursor bigint not null default 0,
  primary key (scope, scope_id),
  constraint sync_cursors_scope_check check (scope in ('workspace', 'account')),
  constraint sync_cursors_scope_id_length check (char_length(scope_id) between 1 and 128),
  constraint sync_cursors_route_check check (
    (scope = 'workspace' and workspace_id = scope_id and account_id is null)
    or (scope = 'account' and account_id = scope_id and workspace_id is null)
  ),
  constraint sync_cursors_last_cursor_check check (last_cursor >= 0)
);

create table public.encrypted_records (
  record_id text primary key,
  actor_user_id uuid not null references auth.users (id),
  scope text not null,
  scope_id text not null,
  workspace_id text references public.workspaces (id),
  account_id text references public.financial_accounts (id),
  key_scope text not null,
  mutation_id text not null,
  envelope_version int not null,
  schema_version int not null,
  record_kind text not null,
  crypto_algorithm_id text not null,
  crypto_key_version int not null,
  crypto_nonce text not null,
  crypto_ciphertext text not null,
  crypto_auth_tag text not null,
  local_revision int not null,
  server_revision int not null default 1,
  server_cursor bigint not null,
  created_at timestamptz not null default now(),
  constraint encrypted_records_record_id_length check (char_length(record_id) between 1 and 128),
  constraint encrypted_records_scope_id_length check (char_length(scope_id) between 1 and 128),
  constraint encrypted_records_mutation_id_length check (char_length(mutation_id) between 1 and 128),
  constraint encrypted_records_scope_check check (scope in ('workspace', 'account')),
  constraint encrypted_records_key_scope_check check (key_scope = scope),
  constraint encrypted_records_route_check check (
    (scope = 'workspace' and workspace_id = scope_id and account_id is null)
    or (scope = 'account' and account_id = scope_id and workspace_id is null)
  ),
  constraint encrypted_records_record_kind_check check (record_kind in ('workspace', 'financial-account', 'ledger-entry')),
  constraint encrypted_records_envelope_version_check check (envelope_version = 1),
  constraint encrypted_records_schema_version_check check (schema_version > 0),
  constraint encrypted_records_algorithm_length check (char_length(crypto_algorithm_id) between 1 and 64),
  constraint encrypted_records_crypto_key_version_check check (crypto_key_version > 0),
  constraint encrypted_records_nonce_length check (char_length(crypto_nonce) between 1 and 128),
  constraint encrypted_records_ciphertext_length check (char_length(crypto_ciphertext) between 1 and 262144),
  constraint encrypted_records_auth_tag_length check (char_length(crypto_auth_tag) between 1 and 128),
  constraint encrypted_records_local_revision_check check (local_revision > 0),
  constraint encrypted_records_server_revision_check check (server_revision > 0),
  constraint encrypted_records_server_cursor_check check (server_cursor > 0),
  constraint encrypted_records_actor_mutation_uidx unique (actor_user_id, mutation_id),
  constraint encrypted_records_scope_cursor_uidx unique (scope, scope_id, server_cursor)
);

create index encrypted_records_scope_kind_cursor_idx
  on public.encrypted_records (scope, scope_id, record_kind, server_cursor);
