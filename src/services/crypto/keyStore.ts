import type { KeyScope } from "../../domain/envelope";
import {
  isPlainObject,
  isPositiveInt32,
  isValidId,
  validateIdentityPublicKey,
} from "../../domain/keyMaterial";
import { CryptoOperationError } from "./errors";

export const KEY_STORE_DB_NAME = "fintrac-key-material";
export const KEY_STORE_DB_VERSION = 1;
export const IDENTITY_KEY_STORE = "identityKeys";
export const DATA_KEY_STORE = "dataKeys";

export interface StoredIdentityKey {
  userId: string;
  publicKey: string;
  keyVersion: number;
  privateKey: CryptoKey;
}

export interface StoredDataKey {
  scope: KeyScope;
  routeId: string;
  dataKeyId: string;
  keyVersion: number;
  key: CryptoKey;
}

function getIndexedDB(): IDBFactory {
  const factory = globalThis.indexedDB;
  if (!factory) throw new CryptoOperationError("indexeddb-unavailable");
  return factory;
}

function openKeyStoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = getIndexedDB().open(KEY_STORE_DB_NAME, KEY_STORE_DB_VERSION);
    } catch {
      reject(new CryptoOperationError("key-store-error"));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDENTITY_KEY_STORE)) {
        db.createObjectStore(IDENTITY_KEY_STORE, { keyPath: "userId" });
      }
      if (!db.objectStoreNames.contains(DATA_KEY_STORE)) {
        db.createObjectStore(DATA_KEY_STORE, {
          keyPath: ["scope", "routeId", "dataKeyId", "keyVersion"],
        });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new CryptoOperationError("key-store-error"));
    request.onblocked = () => reject(new CryptoOperationError("key-store-blocked"));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new CryptoOperationError("key-store-error"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new CryptoOperationError("key-store-error"));
    transaction.onabort = () => reject(new CryptoOperationError("key-store-error"));
  });
}

function normalizeKeyValidationError(error: unknown): CryptoOperationError {
  return error instanceof CryptoOperationError
    ? error
    : new CryptoOperationError("invalid-key-material");
}

function requireStoredKey(key: CryptoKey, expectedType: "private" | "secret"): void {
  try {
    if (
      typeof key !== "object" ||
      key === null ||
      typeof key.extractable !== "boolean" ||
      typeof key.type !== "string"
    ) {
      throw new CryptoOperationError("invalid-key-material");
    }
    const algorithm = (key as { algorithm?: unknown }).algorithm;
    if (typeof algorithm !== "object" || algorithm === null) {
      throw new CryptoOperationError("invalid-key-material");
    }
    const usages = (key as { usages?: unknown }).usages;
    if (!Array.isArray(usages) || !usages.every((usage) => typeof usage === "string")) {
      throw new CryptoOperationError("invalid-key-material");
    }
    if (key.extractable !== false) throw new CryptoOperationError("extractable-key-rejected");
    if (key.type !== expectedType) throw new CryptoOperationError("invalid-key-material");
  } catch (error) {
    throw normalizeKeyValidationError(error);
  }
}

function requireIdentityPrivateKey(key: CryptoKey): void {
  requireStoredKey(key, "private");
  try {
    const algorithm = key.algorithm as { name?: unknown; namedCurve?: unknown };
    if (algorithm.name !== "ECDH" || algorithm.namedCurve !== "P-256") {
      throw new CryptoOperationError("invalid-key-material");
    }
    const usages = key.usages as string[];
    if (!usages.includes("deriveBits")) {
      throw new CryptoOperationError("invalid-key-material");
    }
  } catch (error) {
    throw normalizeKeyValidationError(error);
  }
}

function requireDataKey(key: CryptoKey): void {
  requireStoredKey(key, "secret");
  try {
    const algorithm = key.algorithm as { name?: unknown; length?: unknown };
    if (algorithm.name !== "AES-GCM" || algorithm.length !== 256) {
      throw new CryptoOperationError("invalid-key-material");
    }
    const usages = key.usages as string[];
    if (!usages.includes("encrypt") || !usages.includes("decrypt")) {
      throw new CryptoOperationError("invalid-key-material");
    }
  } catch (error) {
    throw normalizeKeyValidationError(error);
  }
}

function validateStoredIdentity(value: unknown, expectedUserId: string): StoredIdentityKey {
  try {
    if (!isPlainObject(value)) throw new CryptoOperationError("invalid-key-material");
    if (value.userId !== expectedUserId) throw new CryptoOperationError("invalid-key-material");
    const publicKey = validateIdentityPublicKey(value.publicKey);
    if (!publicKey.ok || !isPositiveInt32(value.keyVersion)) {
      throw new CryptoOperationError("invalid-key-material");
    }
    const privateKey = value.privateKey as CryptoKey;
    requireIdentityPrivateKey(privateKey);
    return {
      userId: expectedUserId,
      publicKey: publicKey.value,
      keyVersion: value.keyVersion,
      privateKey,
    };
  } catch (error) {
    throw normalizeKeyValidationError(error);
  }
}

function validateStoredDataKey(
  value: unknown,
  expected: { scope: KeyScope; routeId: string; dataKeyId: string; keyVersion: number },
): StoredDataKey {
  try {
    if (!isPlainObject(value)) throw new CryptoOperationError("invalid-key-material");
    if (
      value.scope !== expected.scope ||
      value.routeId !== expected.routeId ||
      value.dataKeyId !== expected.dataKeyId ||
      value.keyVersion !== expected.keyVersion
    ) {
      throw new CryptoOperationError("invalid-key-material");
    }
    const key = value.key as CryptoKey;
    requireDataKey(key);
    return {
      scope: expected.scope,
      routeId: expected.routeId,
      dataKeyId: expected.dataKeyId,
      keyVersion: expected.keyVersion,
      key,
    };
  } catch (error) {
    throw normalizeKeyValidationError(error);
  }
}

export async function storeIdentityKey(entry: StoredIdentityKey): Promise<void> {
  if (!isValidId(entry.userId)) throw new CryptoOperationError("invalid-key-material");
  const publicKey = validateIdentityPublicKey(entry.publicKey);
  if (!publicKey.ok) throw new CryptoOperationError("invalid-key-material");
  if (!isPositiveInt32(entry.keyVersion)) throw new CryptoOperationError("invalid-key-material");
  requireIdentityPrivateKey(entry.privateKey);

  const db = await openKeyStoreDb();
  try {
    // Keep the whole read/validate/write sequence in one uninterrupted IDB
    // request chain (no await between requests), avoiding browser-specific
    // transaction-inactive behavior.
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(IDENTITY_KEY_STORE, "readwrite");
      const store = transaction.objectStore(IDENTITY_KEY_STORE);
      let settled = false;
      let failure: CryptoOperationError | null = null;

      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        failure = normalizeKeyValidationError(error);
        try {
          transaction.abort();
        } catch {
          // transaction may already be aborting/complete
        }
        reject(failure);
      };

      transaction.onerror = () => fail(new CryptoOperationError("key-store-error"));
      transaction.onabort = () => fail(failure ?? new CryptoOperationError("key-store-error"));
      transaction.oncomplete = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const getRequest = store.get(entry.userId);
      getRequest.onerror = () => fail(new CryptoOperationError("key-store-error"));
      getRequest.onsuccess = () => {
        if (settled) return;
        try {
          const existing = getRequest.result as unknown;
          if (existing !== undefined) {
            const existingIdentity = validateStoredIdentity(existing, entry.userId);
            // Item 4 single-version invariant: one identity version per user.
            if (
              existingIdentity.keyVersion !== entry.keyVersion ||
              existingIdentity.publicKey !== publicKey.value
            ) {
              fail(new CryptoOperationError("identity-key-version-conflict"));
              return;
            }
          }
          const putRequest = store.put({
            userId: entry.userId,
            publicKey: publicKey.value,
            keyVersion: entry.keyVersion,
            privateKey: entry.privateKey,
          });
          putRequest.onerror = () => fail(new CryptoOperationError("key-store-error"));
        } catch (error) {
          fail(error);
        }
      };
    });
  } finally {
    db.close();
  }
}

export async function getIdentityKey(userId: string): Promise<StoredIdentityKey | undefined> {
  if (!isValidId(userId)) throw new CryptoOperationError("invalid-key-material");
  const db = await openKeyStoreDb();
  try {
    const transaction = db.transaction(IDENTITY_KEY_STORE, "readonly");
    const result = await requestResult<unknown>(
      transaction.objectStore(IDENTITY_KEY_STORE).get(userId),
    );
    if (result === undefined) return undefined;
    return validateStoredIdentity(result, userId);
  } finally {
    db.close();
  }
}

export async function storeDataKey(entry: StoredDataKey): Promise<void> {
  if (entry.scope !== "workspace" && entry.scope !== "account") {
    throw new CryptoOperationError("invalid-key-material");
  }
  if (!isValidId(entry.routeId) || !isValidId(entry.dataKeyId)) {
    throw new CryptoOperationError("invalid-key-material");
  }
  if (!isPositiveInt32(entry.keyVersion)) throw new CryptoOperationError("invalid-key-material");
  requireDataKey(entry.key);

  const db = await openKeyStoreDb();
  try {
    const transaction = db.transaction(DATA_KEY_STORE, "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(DATA_KEY_STORE).put({
      scope: entry.scope,
      routeId: entry.routeId,
      dataKeyId: entry.dataKeyId,
      keyVersion: entry.keyVersion,
      key: entry.key,
    });
    await done;
  } finally {
    db.close();
  }
}

export async function getDataKey(
  scope: KeyScope,
  routeId: string,
  dataKeyId: string,
  keyVersion: number,
): Promise<StoredDataKey | undefined> {
  if (scope !== "workspace" && scope !== "account") {
    throw new CryptoOperationError("invalid-key-material");
  }
  if (!isValidId(routeId) || !isValidId(dataKeyId) || !isPositiveInt32(keyVersion)) {
    throw new CryptoOperationError("invalid-key-material");
  }
  const db = await openKeyStoreDb();
  try {
    const transaction = db.transaction(DATA_KEY_STORE, "readonly");
    const result = await requestResult<unknown>(
      transaction.objectStore(DATA_KEY_STORE).get([scope, routeId, dataKeyId, keyVersion]),
    );
    if (result === undefined) return undefined;
    return validateStoredDataKey(result, { scope, routeId, dataKeyId, keyVersion });
  } finally {
    db.close();
  }
}

export async function clearKeyStore(): Promise<void> {
  const db = await openKeyStoreDb();
  try {
    const transaction = db.transaction([IDENTITY_KEY_STORE, DATA_KEY_STORE], "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(IDENTITY_KEY_STORE).clear();
    transaction.objectStore(DATA_KEY_STORE).clear();
    await done;
  } finally {
    db.close();
  }
}
