import {
  validateEnvelope,
  type EncryptedRecordEnvelope,
  type RecordKind,
} from "../../src/domain/envelope";
import {
  isCanonicalBase64Url,
  isPlainObject,
  isPositiveInt32,
  isValidId,
  validateDataKeyBundle,
  validateIdentityPublicKey,
  validatePasswordWrap,
  validateRecoveryWrap,
  type DataKeyBundle,
  type PasswordWrap,
  type RecoveryWrap,
} from "../../src/domain/keyMaterial";
import { ApiError } from "./http";

const MAX_BIGINT = 9223372036854775807n;

function invalidInput(): never {
  throw new ApiError(400, "invalid-input");
}

function requireExactObject(
  value: unknown,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!isPlainObject(value)) invalidInput();
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalidInput();
  }
  for (const key of requiredKeys) {
    if (!(key in value)) invalidInput();
  }
  return value;
}

function absents(value: unknown): boolean {
  return value === undefined || value === null;
}

export interface IdentityCreateBody {
  identityPublicKey: string;
  keyVersion: number;
  passwordWrap: PasswordWrap;
  recoveryWrap: RecoveryWrap;
  deviceId: string;
}

export function validateIdentityCreateBody(value: unknown): IdentityCreateBody {
  const object = requireExactObject(value, [
    "identityPublicKey",
    "keyVersion",
    "passwordWrap",
    "recoveryWrap",
    "deviceId",
  ]);
  const publicKey = validateIdentityPublicKey(object.identityPublicKey);
  if (!publicKey.ok) invalidInput();
  if (!isPositiveInt32(object.keyVersion)) invalidInput();
  const passwordWrap = validatePasswordWrap(object.passwordWrap);
  if (!passwordWrap.ok) invalidInput();
  const recoveryWrap = validateRecoveryWrap(object.recoveryWrap);
  if (!recoveryWrap.ok) invalidInput();
  if (passwordWrap.value.keyVersion !== object.keyVersion) invalidInput();
  if (recoveryWrap.value.keyVersion !== object.keyVersion) invalidInput();
  if (!isValidId(object.deviceId)) invalidInput();
  return {
    identityPublicKey: publicKey.value,
    keyVersion: object.keyVersion,
    passwordWrap: passwordWrap.value,
    recoveryWrap: recoveryWrap.value,
    deviceId: object.deviceId,
  };
}

export interface IdentityRewrapBody {
  expectedRevision: number;
  passwordWrap: PasswordWrap;
}

export function validateIdentityRewrapBody(value: unknown): IdentityRewrapBody {
  const object = requireExactObject(value, ["expectedRevision", "passwordWrap"]);
  if (
    typeof object.expectedRevision !== "number" ||
    !Number.isSafeInteger(object.expectedRevision) ||
    object.expectedRevision < 1
  ) {
    invalidInput();
  }
  const passwordWrap = validatePasswordWrap(object.passwordWrap);
  if (!passwordWrap.ok) invalidInput();
  return {
    expectedRevision: object.expectedRevision,
    passwordWrap: passwordWrap.value,
  };
}

export function validateDeviceRegisterBody(value: unknown): { deviceId: string } {
  const object = requireExactObject(value, ["deviceId"]);
  if (!isValidId(object.deviceId)) invalidInput();
  return { deviceId: object.deviceId };
}

function singleQueryParam(url: URL, name: string): string | null {
  const values = url.searchParams.getAll(name);
  if (values.length > 1) invalidInput();
  return values.length === 1 ? values[0] : null;
}

export function validateDeviceDeleteQuery(request: Request): { deviceId: string } {
  const deviceId = singleQueryParam(new URL(request.url), "deviceId");
  if (deviceId === null || !isValidId(deviceId)) invalidInput();
  return { deviceId };
}

export interface WorkspaceCreateBody {
  workspaceId: string;
  accountId: string | null;
  workspaceKey: DataKeyBundle;
  accountKey: DataKeyBundle | null;
}

export function validateWorkspaceCreateBody(value: unknown): WorkspaceCreateBody {
  const object = requireExactObject(
    value,
    ["workspaceId", "workspaceKey"],
    ["accountId", "accountKey"],
  );
  if (!isValidId(object.workspaceId)) invalidInput();
  const workspaceKey = validateDataKeyBundle(object.workspaceKey);
  if (!workspaceKey.ok) invalidInput();

  const hasAccountId = !absents(object.accountId);
  const hasAccountKey = !absents(object.accountKey);
  if (hasAccountId !== hasAccountKey) invalidInput();

  let accountId: string | null = null;
  let accountKey: DataKeyBundle | null = null;
  if (hasAccountId && hasAccountKey) {
    if (!isValidId(object.accountId)) invalidInput();
    const validatedAccountKey = validateDataKeyBundle(object.accountKey);
    if (!validatedAccountKey.ok) invalidInput();
    if (validatedAccountKey.value.dataKeyId === workspaceKey.value.dataKeyId) invalidInput();
    accountId = object.accountId as string;
    accountKey = validatedAccountKey.value;
  }

  return {
    workspaceId: object.workspaceId,
    accountId,
    workspaceKey: workspaceKey.value,
    accountKey,
  };
}

export interface ValidatedRecordBody {
  envelope: EncryptedRecordEnvelope;
  scopeId: string;
}

const WORKSPACE_SCOPE_KINDS: readonly RecordKind[] = ["workspace"];
const ACCOUNT_SCOPE_KINDS: readonly RecordKind[] = ["financial-account", "ledger-entry"];

export function validateRecordCreateBody(value: unknown): ValidatedRecordBody {
  if (!isPlainObject(value)) invalidInput();
  if ("ack" in value) invalidInput();
  const validated = validateEnvelope(value);
  if (!validated.ok) invalidInput();
  const envelope = validated.value;
  if (envelope.ack !== undefined) invalidInput();

  if (envelope.keyScope === "workspace") {
    if (!WORKSPACE_SCOPE_KINDS.includes(envelope.recordKind)) invalidInput();
    if (!isValidId(envelope.workspaceId)) invalidInput();
    if (envelope.accountId !== undefined) invalidInput();
  } else {
    if (!ACCOUNT_SCOPE_KINDS.includes(envelope.recordKind)) invalidInput();
    if (!isValidId(envelope.accountId)) invalidInput();
    if (envelope.workspaceId !== undefined) invalidInput();
  }

  if (!isValidId(envelope.recordId)) invalidInput();
  if (!isValidId(envelope.sync.mutationId)) invalidInput();
  if (!isPositiveInt32(envelope.schemaVersion)) invalidInput();
  if (!isPositiveInt32(envelope.sync.localRevision)) invalidInput();
  if (!isPositiveInt32(envelope.crypto.keyVersion)) invalidInput();
  if (envelope.crypto.algorithmId !== "AES-256-GCM") invalidInput();
  if (!isCanonicalBase64Url(envelope.crypto.nonce, 12, 12)) invalidInput();
  if (!isCanonicalBase64Url(envelope.crypto.ciphertext, 1, 131072)) invalidInput();
  if (!isCanonicalBase64Url(envelope.crypto.authTag, 16, 16)) invalidInput();

  const scopeId =
    envelope.keyScope === "workspace"
      ? (envelope.workspaceId as string)
      : (envelope.accountId as string);
  return { envelope, scopeId };
}

export interface ListRecordsQuery {
  scope: "workspace" | "account";
  scopeId: string;
  cursor: string | null;
  limit: number;
}

export function validateListRecordsQuery(request: Request): ListRecordsQuery {
  const url = new URL(request.url);
  const scope = singleQueryParam(url, "scope");
  if (scope !== "workspace" && scope !== "account") invalidInput();
  const scopeId = singleQueryParam(url, "scopeId");
  if (scopeId === null || !isValidId(scopeId)) invalidInput();

  const cursor = singleQueryParam(url, "cursor");
  if (cursor !== null) {
    if (!/^[0-9]{1,19}$/.test(cursor)) invalidInput();
    try {
      if (BigInt(cursor) > MAX_BIGINT) invalidInput();
    } catch {
      invalidInput();
    }
  }

  const rawLimit = singleQueryParam(url, "limit");
  let limit = 50;
  if (rawLimit !== null) {
    if (!/^[0-9]{1,3}$/.test(rawLimit)) invalidInput();
    limit = Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalidInput();
  }

  return { scope, scopeId, cursor, limit };
}
