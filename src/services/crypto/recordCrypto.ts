import {
  RECORD_KINDS,
  validateEnvelope,
  type CryptoEnvelopePayload,
  type EncryptedRecordEnvelope,
  type KeyScope,
  type RecordKind,
} from "../../domain/envelope";
import { isPositiveInt32, isValidId } from "../../domain/keyMaterial";
import { decryptAesGcm, encryptAesGcm } from "./aesGcm";
import { CryptoOperationError } from "./errors";

const RECORD_ALGORITHM = "AES-256-GCM";

export interface RecordAadInput {
  envelopeVersion: 1;
  schemaVersion: number;
  recordKind: RecordKind;
  recordId: string;
  keyScope: KeyScope;
  workspaceId?: string;
  accountId?: string;
  algorithmId: string;
  keyVersion: number;
}

export function canonicalRecordAadString(input: RecordAadInput): string {
  if (input.envelopeVersion !== 1) throw new CryptoOperationError("invalid-envelope");
  if (!isPositiveInt32(input.schemaVersion) || input.schemaVersion !== 1) {
    throw new CryptoOperationError("invalid-envelope");
  }
  if (!(RECORD_KINDS as readonly string[]).includes(input.recordKind)) {
    throw new CryptoOperationError("invalid-envelope");
  }
  if (!isValidId(input.recordId)) throw new CryptoOperationError("invalid-envelope");
  if (typeof input.algorithmId !== "string" || input.algorithmId.length === 0) {
    throw new CryptoOperationError("invalid-envelope");
  }
  if (!isPositiveInt32(input.keyVersion)) throw new CryptoOperationError("invalid-envelope");

  let route: { workspaceId: string } | { accountId: string };
  if (input.keyScope === "workspace") {
    if (!isValidId(input.workspaceId) || input.accountId !== undefined) {
      throw new CryptoOperationError("invalid-envelope");
    }
    route = { workspaceId: input.workspaceId };
  } else if (input.keyScope === "account") {
    if (!isValidId(input.accountId) || input.workspaceId !== undefined) {
      throw new CryptoOperationError("invalid-envelope");
    }
    route = { accountId: input.accountId };
  } else {
    throw new CryptoOperationError("invalid-envelope");
  }

  return JSON.stringify({
    type: "fintrac-record-aad",
    aadVersion: 1,
    envelopeVersion: input.envelopeVersion,
    schemaVersion: input.schemaVersion,
    recordKind: input.recordKind,
    recordId: input.recordId,
    keyScope: input.keyScope,
    route,
    algorithmId: input.algorithmId,
    keyVersion: input.keyVersion,
  });
}

export function recordAadBytes(input: RecordAadInput): Uint8Array {
  return new TextEncoder().encode(canonicalRecordAadString(input));
}

export interface RecordEncryptMetadata {
  envelopeVersion: 1;
  schemaVersion: number;
  recordKind: RecordKind;
  recordId: string;
  keyScope: KeyScope;
  workspaceId?: string;
  accountId?: string;
  keyVersion: number;
}

export async function encryptRecordPayload(
  dataKey: CryptoKey,
  metadata: RecordEncryptMetadata,
  plaintext: Uint8Array,
): Promise<CryptoEnvelopePayload> {
  const aad = recordAadBytes({
    envelopeVersion: metadata.envelopeVersion,
    schemaVersion: metadata.schemaVersion,
    recordKind: metadata.recordKind,
    recordId: metadata.recordId,
    keyScope: metadata.keyScope,
    workspaceId: metadata.workspaceId,
    accountId: metadata.accountId,
    algorithmId: RECORD_ALGORITHM,
    keyVersion: metadata.keyVersion,
  });
  const fields = await encryptAesGcm(dataKey, plaintext, aad);
  return {
    algorithmId: RECORD_ALGORITHM,
    keyVersion: metadata.keyVersion,
    nonce: fields.nonce,
    ciphertext: fields.ciphertext,
    authTag: fields.authTag,
  };
}

export async function decryptRecordPayload(
  dataKey: CryptoKey,
  envelopeValue: EncryptedRecordEnvelope | unknown,
): Promise<Uint8Array> {
  const validated = validateEnvelope(envelopeValue);
  if (!validated.ok) throw new CryptoOperationError("invalid-envelope");
  const envelope = validated.value;
  if (envelope.crypto.algorithmId !== RECORD_ALGORITHM) {
    throw new CryptoOperationError("unsupported-algorithm");
  }
  const aad = recordAadBytes({
    envelopeVersion: envelope.envelopeVersion,
    schemaVersion: envelope.schemaVersion,
    recordKind: envelope.recordKind,
    recordId: envelope.recordId,
    keyScope: envelope.keyScope,
    workspaceId: envelope.workspaceId,
    accountId: envelope.accountId,
    algorithmId: envelope.crypto.algorithmId,
    keyVersion: envelope.crypto.keyVersion,
  });
  return decryptAesGcm(dataKey, envelope.crypto, aad);
}
