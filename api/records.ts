import { validateEnvelope, type EncryptedRecordEnvelope } from "../src/domain/envelope.js";
import { authenticate, requireActiveDeviceId } from "./_lib/auth.js";
import {
  validateListRecordsQuery,
  validateRecordCreateBody,
} from "./_lib/contracts.js";
import {
  ApiError,
  okJson,
  readJsonBody,
  requireMethod,
  throwIfDatabaseError,
  toErrorResponse,
} from "./_lib/http.js";

interface AppendRow {
  record_id?: string;
  server_revision?: number;
  server_cursor?: string;
  replayed?: boolean;
}

interface StoredRecordRow {
  record_id: string;
  envelope_version: 1;
  schema_version: number;
  record_kind: EncryptedRecordEnvelope["recordKind"];
  key_scope: EncryptedRecordEnvelope["keyScope"];
  scope_id: string;
  workspace_id: string | null;
  account_id: string | null;
  crypto_algorithm_id: string;
  crypto_key_version: number;
  crypto_nonce: string;
  crypto_ciphertext: string;
  crypto_auth_tag: string;
  mutation_id: string;
  local_revision: number;
  server_revision: number;
  server_cursor: string;
  created_at: string;
}

function mapStoredRow(row: StoredRecordRow): EncryptedRecordEnvelope {
  const envelope: EncryptedRecordEnvelope = {
    envelopeVersion: row.envelope_version,
    schemaVersion: row.schema_version,
    recordKind: row.record_kind,
    recordId: row.record_id,
    ...(row.key_scope === "workspace"
      ? { workspaceId: row.workspace_id ?? row.scope_id }
      : { accountId: row.account_id ?? row.scope_id }),
    keyScope: row.key_scope,
    crypto: {
      algorithmId: row.crypto_algorithm_id,
      keyVersion: row.crypto_key_version,
      nonce: row.crypto_nonce,
      ciphertext: row.crypto_ciphertext,
      authTag: row.crypto_auth_tag,
    },
    sync: {
      mutationId: row.mutation_id,
      localRevision: row.local_revision,
    },
    ack: {
      mutationId: row.mutation_id,
      recordId: row.record_id,
      serverRevision: Number(row.server_revision),
      serverCursor: String(row.server_cursor),
    },
  };
  const validated = validateEnvelope(envelope);
  if (!validated.ok) throw new ApiError(500, "internal-error");
  return validated.value;
}

async function appendRecord(
  request: Request,
  context: Awaited<ReturnType<typeof authenticate>>,
): Promise<Response> {
  const body = validateRecordCreateBody(await readJsonBody(request));
  const envelope = body.envelope;
  const { data, error } = await context.supabase.rpc("append_encrypted_record", {
    p_envelope_version: envelope.envelopeVersion,
    p_schema_version: envelope.schemaVersion,
    p_record_kind: envelope.recordKind,
    p_record_id: envelope.recordId,
    p_key_scope: envelope.keyScope,
    p_scope_id: body.scopeId,
    p_algorithm_id: envelope.crypto.algorithmId,
    p_key_version: envelope.crypto.keyVersion,
    p_nonce: envelope.crypto.nonce,
    p_ciphertext: envelope.crypto.ciphertext,
    p_auth_tag: envelope.crypto.authTag,
    p_mutation_id: envelope.sync.mutationId,
    p_local_revision: envelope.sync.localRevision,
    p_device_id: requireActiveDeviceId(context),
  });
  throwIfDatabaseError(error);
  const rows = Array.isArray(data) ? (data as AppendRow[]) : [];
  const row = rows[0];
  if (!row) throw new ApiError(500, "internal-error");
  const ack = {
    mutationId: envelope.sync.mutationId,
    recordId: String(row.record_id ?? envelope.recordId),
    serverRevision: Number(row.server_revision),
    serverCursor: String(row.server_cursor),
  };
  return okJson({ ack }, row.replayed === true ? 200 : 201);
}

async function listRecords(
  request: Request,
  context: Awaited<ReturnType<typeof authenticate>>,
): Promise<Response> {
  const query = validateListRecordsQuery(request);
  const { data, error } = await context.supabase.rpc("list_encrypted_records", {
    p_scope: query.scope,
    p_scope_id: query.scopeId,
    p_after_cursor: query.cursor,
    p_limit: query.limit + 1,
  });
  throwIfDatabaseError(error);
  const rows = Array.isArray(data) ? (data as StoredRecordRow[]) : [];
  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  const records = pageRows.map(mapStoredRow);
  const nextCursor =
    hasMore && records.length > 0
      ? (records[records.length - 1]?.ack?.serverCursor ?? null)
      : null;
  return okJson({ records, nextCursor, hasMore });
}

export default async function handler(request: Request): Promise<Response> {
  try {
    requireMethod(request, ["GET", "POST"]);
    const context = await authenticate(request);
    if (request.method.toUpperCase() === "POST") {
      return await appendRecord(request, context);
    }
    return await listRecords(request, context);
  } catch (error) {
    return toErrorResponse(error);
  }
}
