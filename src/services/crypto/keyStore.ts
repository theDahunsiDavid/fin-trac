import type { KeyScope } from "../../domain/envelope";
import {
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

function requireStoredKey(key: CryptoKey, expectedType: "private" | "secret"): void {
  if (
    typeof key !== "object" ||
    key === null ||
    typeof key.extractable !== "boolean" ||
    typeof key.type !== "string"
  ) {
    throw new CryptoOperationError("invalid-key-material");
  }
  if (key.extractable !== false) throw new CryptoOperationError("extractable-key-rejected");
  if (key.type !== expectedType) throw new CryptoOperationError("invalid-key-material");
}

export async function storeIdentityKey(entry: StoredIdentityKey): Promise<void> {
  if (!isValidId(entry.userId)) throw new CryptoOperationError("invalid-key-material");
  const publicKey = validateIdentityPublicKey(entry.publicKey);
  if (!publicKey.ok) throw new CryptoOperationError("invalid-key-material");
  if (!isPositiveInt32(entry.keyVersion)) throw new CryptoOperationError("invalid-key-material");
  requireStoredKey(entry.privateKey, "private");

  const db = await openKeyStoreDb();
  try {
    const transaction = db.transaction(IDENTITY_KEY_STORE, "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(IDENTITY_KEY_STORE).put({
      userId: entry.userId,
      publicKey: publicKey.value,
      keyVersion: entry.keyVersion,
      privateKey: entry.privateKey,
    });
    await done;
  } finally {
    db.close();
  }
}

export async function getIdentityKey(userId: string): Promise<StoredIdentityKey | undefined> {
  if (!isValidId(userId)) throw new CryptoOperationError("invalid-key-material");
  const db = await openKeyStoreDb();
  try {
    const transaction = db.transaction(IDENTITY_KEY_STORE, "readonly");
    const result = await requestResult<StoredIdentityKey | undefined>(
      transaction.objectStore(IDENTITY_KEY_STORE).get(userId),
    );
    return result;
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
  requireStoredKey(entry.key, "secret");
  if (entry.key.algorithm?.name !== "AES-GCM") {
    throw new CryptoOperationError("invalid-key-material");
  }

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
    const result = await requestResult<StoredDataKey | undefined>(
      transaction.objectStore(DATA_KEY_STORE).get([scope, routeId, dataKeyId, keyVersion]),
    );
    return result;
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
