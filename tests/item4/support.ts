import { randomUUID } from "node:crypto";
import bootstrapHandler from "../../api/bootstrap";
import identityKeysHandler from "../../api/identity-keys";
import recordsHandler from "../../api/records";
import workspacesHandler from "../../api/workspaces";
import type { EncryptedRecordEnvelope, KeyScope, RecordKind } from "../../src/domain/envelope";
import type { PasswordWrap, RecoveryWrap } from "../../src/domain/keyMaterial";
import {
  encodeIdentityPublicKey,
  exportIdentityPrivateKeyPkcs8,
  exportIdentityPublicKeyRaw,
  generateIdentityKeyPair,
  importIdentityPrivateKeyPkcs8,
} from "../../src/services/crypto/identityKey";
import {
  encodeRecoveryKey,
  generateRecoveryKey,
  wrapIdentityWithPassword,
  wrapIdentityWithRecovery,
} from "../../src/services/crypto/identityWraps";
import {
  generateDataKeyRaw,
  importDataKey,
  unwrapDataKeyForOwner,
  wrapDataKeyForOwner,
} from "../../src/services/crypto/dataKeyWrap";
import {
  encryptRecordPayload,
  type RecordEncryptMetadata,
} from "../../src/services/crypto/recordCrypto";
import {
  KEY_STORE_DB_NAME,
  DATA_KEY_STORE,
  IDENTITY_KEY_STORE,
} from "../../src/services/crypto/keyStore";
import {
  callHandler,
  signUpSyntheticUser,
  type HandlerResult,
  type LocalConfig,
  type SyntheticUser,
} from "./helpers";

export interface IdentityUser {
  user: SyntheticUser;
  deviceId: string;
  pkcs8: Uint8Array;
  privateKey: CryptoKey;
  publicKey: string;
  password: string;
  passwordWrap: PasswordWrap;
  recoveryKey: Uint8Array;
  recoveryKeyEncoded: string;
  recoveryWrap: RecoveryWrap;
}

export interface DataKeyKit {
  dataKeyId: string;
  key: CryptoKey;
  bundle: { dataKeyId: string; keyVersion: number; wrap: unknown };
}

export interface BootstrapMetadata {
  workspaces: { workspaceId: string; createdAt: string }[];
  memberships: { workspaceId: string; role: string; status: string; createdAt: string; revokedAt: string | null }[];
  accounts: { accountId: string; status: string; owned: boolean; createdAt: string }[];
  dataKeys: {
    dataKeyId: string;
    scope: KeyScope;
    workspaceId: string | null;
    accountId: string | null;
    keyVersion: number;
    status: string;
    createdAt: string;
  }[];
  wrappedDataKeys: { dataKeyId: string; recipientUserId: string; wrap: unknown; createdAt: string }[];
  device: { deviceId: string; createdAt: string; lastSeenAt: string };
}

export interface ListResponse {
  records: EncryptedRecordEnvelope[];
  nextCursor: string | null;
  hasMore: boolean;
}

export async function createIdentityUser(
  config: LocalConfig,
  label: string,
): Promise<IdentityUser> {
  const user = await signUpSyntheticUser(config, label);
  const deviceId = `dev-${label}-${randomUUID().slice(0, 8)}`;
  const pair = await generateIdentityKeyPair();
  const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
  const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
  const password = `Synthetic-${label}-${randomUUID()}-Aa1!`;
  const passwordWrap = await wrapIdentityWithPassword(pkcs8, {
    password,
    userId: user.userId,
    keyVersion: 1,
    iterations: 100_000,
  });
  const recoveryKey = generateRecoveryKey();
  const recoveryKeyEncoded = encodeRecoveryKey(recoveryKey);
  const recoveryWrap = await wrapIdentityWithRecovery(pkcs8, {
    recoveryKey,
    userId: user.userId,
    keyVersion: 1,
  });
  const created = await callHandler(identityKeysHandler, {
    method: "POST",
    path: "/api/identity-keys",
    token: user.accessToken,
    body: {
      identityPublicKey: publicKey,
      keyVersion: 1,
      passwordWrap,
      recoveryWrap,
      deviceId,
    },
  });
  if (created.status !== 201) {
    throw new Error(`identity bootstrap failed with status ${created.status}`);
  }
  return {
    user,
    deviceId,
    pkcs8,
    privateKey: await importIdentityPrivateKeyPkcs8(pkcs8),
    publicKey,
    password,
    passwordWrap,
    recoveryKey,
    recoveryKeyEncoded,
    recoveryWrap,
  };
}

export async function createDataKey(
  owner: IdentityUser,
  scope: KeyScope,
  routeId: string,
  dataKeyId: string,
): Promise<DataKeyKit> {
  const raw = generateDataKeyRaw();
  const wrap = await wrapDataKeyForOwner(raw, {
    recipientUserId: owner.user.userId,
    dataKeyId,
    keyVersion: 1,
    scope,
    routeId,
    ownerPublicKey: owner.publicKey,
  });
  return {
    dataKeyId,
    key: await importDataKey(raw),
    bundle: { dataKeyId, keyVersion: 1, wrap },
  };
}

export async function createWorkspace(
  owner: IdentityUser,
  input: { workspaceId: string; accountId: string | null; dataKeyIdPrefix: string },
): Promise<{ workspaceKey: DataKeyKit; accountKey: DataKeyKit | null }> {
  const workspaceKey = await createDataKey(
    owner,
    "workspace",
    input.workspaceId,
    `${input.dataKeyIdPrefix}-ws`,
  );
  const accountKey =
    input.accountId === null
      ? null
      : await createDataKey(
          owner,
          "account",
          input.accountId,
          `${input.dataKeyIdPrefix}-acct`,
        );
  const response = await callHandler(workspacesHandler, {
    method: "POST",
    path: "/api/workspaces",
    token: owner.user.accessToken,
    deviceId: owner.deviceId,
    body: {
      workspaceId: input.workspaceId,
      ...(input.accountId === null ? {} : { accountId: input.accountId }),
      workspaceKey: workspaceKey.bundle,
      ...(accountKey === null ? {} : { accountKey: accountKey.bundle }),
    },
  });
  if (response.status !== 201) {
    throw new Error(`workspace bootstrap failed with status ${response.status}`);
  }
  return { workspaceKey, accountKey };
}

export async function fetchBootstrap(
  owner: IdentityUser,
  deviceId = owner.deviceId,
): Promise<BootstrapMetadata> {
  const response = await callHandler(bootstrapHandler, {
    path: "/api/bootstrap",
    token: owner.user.accessToken,
    deviceId,
  });
  if (response.status !== 200) {
    throw new Error(`bootstrap metadata failed with status ${response.status}`);
  }
  return response.body as BootstrapMetadata;
}

export async function unwrapBootstrapDataKey(
  owner: IdentityUser,
  dataKeyId: string,
  scope: KeyScope,
  routeId: string,
  deviceId = owner.deviceId,
): Promise<CryptoKey> {
  const metadata = await fetchBootstrap(owner, deviceId);
  const matched = metadata.wrappedDataKeys.find((row) => row.dataKeyId === dataKeyId);
  if (!matched) throw new Error(`wrapped data key ${dataKeyId} not found`);
  return unwrapDataKeyForOwner(matched.wrap, owner.privateKey, {
    recipientUserId: owner.user.userId,
    dataKeyId,
    keyVersion: 1,
    scope,
    routeId,
  });
}

export function workspaceMetadata(workspaceId: string, recordId: string): RecordEncryptMetadata {
  return {
    envelopeVersion: 1,
    schemaVersion: 1,
    recordKind: "workspace" as RecordKind,
    recordId,
    keyScope: "workspace",
    workspaceId,
    keyVersion: 1,
  };
}

export function accountMetadata(
  accountId: string,
  recordId: string,
  recordKind: "ledger-entry" | "financial-account" = "ledger-entry",
): RecordEncryptMetadata {
  return {
    envelopeVersion: 1,
    schemaVersion: 1,
    recordKind,
    recordId,
    keyScope: "account",
    accountId,
    keyVersion: 1,
  };
}

export async function makeRecordBody(
  dataKey: CryptoKey,
  metadata: RecordEncryptMetadata,
  plaintext: string,
  mutationId: string,
): Promise<Record<string, unknown>> {
  const payload = await encryptRecordPayload(
    dataKey,
    metadata,
    new TextEncoder().encode(plaintext),
  );
  return {
    envelopeVersion: metadata.envelopeVersion,
    schemaVersion: metadata.schemaVersion,
    recordKind: metadata.recordKind,
    recordId: metadata.recordId,
    ...(metadata.workspaceId === undefined ? {} : { workspaceId: metadata.workspaceId }),
    ...(metadata.accountId === undefined ? {} : { accountId: metadata.accountId }),
    keyScope: metadata.keyScope,
    crypto: payload,
    sync: { mutationId, localRevision: 1 },
  };
}

export async function appendRecordBody(
  owner: IdentityUser,
  body: Record<string, unknown>,
  deviceId = owner.deviceId,
): Promise<HandlerResult> {
  return callHandler(recordsHandler, {
    method: "POST",
    path: "/api/records",
    token: owner.user.accessToken,
    deviceId,
    body,
  });
}

export async function listRecordPage(
  owner: IdentityUser,
  scope: KeyScope,
  scopeId: string,
  query: { cursor?: string; limit?: number } = {},
  deviceId = owner.deviceId,
): Promise<HandlerResult> {
  const params = new URLSearchParams({ scope, scopeId });
  if (query.cursor !== undefined) params.set("cursor", query.cursor);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  return callHandler(recordsHandler, {
    path: `/api/records?${params.toString()}`,
    token: owner.user.accessToken,
    deviceId,
  });
}

export async function readAllKeyMaterialRecords(): Promise<Record<string, unknown>[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(KEY_STORE_DB_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const records: Record<string, unknown>[] = [];
    for (const storeName of [IDENTITY_KEY_STORE, DATA_KEY_STORE]) {
      if (!db.objectStoreNames.contains(storeName)) continue;
      const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const transaction = db.transaction(storeName, "readonly");
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
        request.onerror = () => reject(request.error);
      });
      records.push(...rows);
    }
    return records;
  } finally {
    db.close();
  }
}
