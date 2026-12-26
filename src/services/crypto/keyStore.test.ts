// @vitest-environment node
// src/test/setup.ts already installs fake-indexeddb globally for this test environment.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importAesGcmKey } from "./aesGcm";
import { encodeBase64Url } from "./base64url";
import { CryptoOperationError } from "./errors";
import { generateDataKeyRaw, unwrapDataKeyForOwner, wrapDataKeyForOwner } from "./dataKeyWrap";
import {
  encodeIdentityPublicKey,
  exportIdentityPrivateKeyPkcs8,
  exportIdentityPublicKeyRaw,
  generateIdentityKeyPair,
  importIdentityPrivateKeyPkcs8,
} from "./identityKey";
import {
  KEY_STORE_DB_NAME,
  clearKeyStore,
  getDataKey,
  getIdentityKey,
  storeDataKey,
  storeIdentityKey,
} from "./keyStore";
import { decryptRecordPayload, encryptRecordPayload } from "./recordCrypto";

const USER_A = "11111111-1111-1111-1111-111111111111";

async function readAllRecords(storeName: string): Promise<Record<string, unknown>[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(KEY_STORE_DB_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readonly");
      const request = transaction.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writeRawRecord(storeName: string, value: Record<string, unknown>): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(KEY_STORE_DB_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.objectStore(storeName).put(value);
    });
  } finally {
    db.close();
  }
}

function installMemoryStorage(name: "localStorage" | "sessionStorage"): {
  map: Map<string, string>;
  restore: () => void;
} {
  const map = new Map<string, string>([["sentinel", "keep"]]);
  const storage = {
    get length() {
      return map.size;
    },
    clear: vi.fn(() => map.clear()),
    getItem: vi.fn((key: string) => map.get(key) ?? null),
    key: vi.fn((index: number) => Array.from(map.keys())[index] ?? null),
    removeItem: vi.fn((key: string) => {
      map.delete(key);
    }),
    setItem: vi.fn((key: string, value: string) => {
      map.set(String(key), String(value));
    }),
  } as unknown as Storage;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value: storage, configurable: true, writable: true });
  return {
    map,
    restore: () => {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        delete (globalThis as Record<string, unknown>)[name];
      }
    },
  };
}

async function readAllDatabasesRecords(): Promise<
  { database: string; store: string; values: unknown[] }[]
> {
  const databases = await indexedDB.databases();
  const result: { database: string; store: string; values: unknown[] }[] = [];
  for (const database of databases) {
    if (!database.name) continue;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(database.name as string);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      for (const storeName of Array.from(db.objectStoreNames)) {
        const values = await new Promise<unknown[]>((resolve, reject) => {
          const transaction = db.transaction(storeName, "readonly");
          const request = transaction.objectStore(storeName).getAll();
          request.onsuccess = () => resolve(request.result as unknown[]);
          request.onerror = () => reject(request.error);
        });
        result.push({ database: database.name, store: storeName, values });
      }
    } finally {
      db.close();
    }
  }
  return result;
}

function collectPrimitiveValues(
  value: unknown,
  values: unknown[],
): { binaryFound: boolean } {
  if (value instanceof CryptoKey) return { binaryFound: false };
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return { binaryFound: true };
  if (Array.isArray(value)) {
    let binaryFound = false;
    for (const item of value) binaryFound = collectPrimitiveValues(item, values).binaryFound || binaryFound;
    return { binaryFound };
  }
  if (typeof value === "object" && value !== null) {
    let binaryFound = false;
    for (const child of Object.values(value)) {
      binaryFound = collectPrimitiveValues(child, values).binaryFound || binaryFound;
    }
    return { binaryFound };
  }
  values.push(value);
  return { binaryFound: false };
}

beforeEach(async () => {
  await clearKeyStore();
});

afterEach(async () => {
  await clearKeyStore();
  vi.restoreAllMocks();
});

describe("separate key-material IndexedDB", () => {
  it("stores only nonextractable CryptoKeys and metadata and survives new connections", async () => {
    const pair = await generateIdentityKeyPair();
    const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    const privateKey = await importIdentityPrivateKeyPkcs8(pkcs8);
    expect(privateKey.extractable).toBe(false);

    await storeIdentityKey({ userId: USER_A, publicKey, keyVersion: 1, privateKey });
    const storedIdentity = await getIdentityKey(USER_A);
    expect(storedIdentity).toBeDefined();
    expect(storedIdentity?.privateKey.extractable).toBe(false);
    expect(storedIdentity?.privateKey.type).toBe("private");
    expect(storedIdentity?.publicKey).toBe(publicKey);

    const rawDataKey = generateDataKeyRaw();
    const wrap = await wrapDataKeyForOwner(rawDataKey, {
      recipientUserId: USER_A,
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      scope: "workspace",
      routeId: "ws-a",
      ownerPublicKey: publicKey,
    });
    const dataKey = await unwrapDataKeyForOwner(wrap, storedIdentity!.privateKey, {
      recipientUserId: USER_A,
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      scope: "workspace",
      routeId: "ws-a",
    });
    await storeDataKey({
      scope: "workspace",
      routeId: "ws-a",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: dataKey,
    });

    // New connections simulate a reload; both keys remain usable.
    const retrievedIdentity = await getIdentityKey(USER_A);
    const retrievedDataKey = await getDataKey("workspace", "ws-a", "key-ws-a", 1);
    expect(retrievedIdentity?.privateKey.extractable).toBe(false);
    expect(retrievedDataKey?.key.extractable).toBe(false);
    expect(retrievedDataKey?.key.type).toBe("secret");
    expect(retrievedDataKey?.key.algorithm.name).toBe("AES-GCM");
    expect(await getDataKey("workspace", "ws-a", "key-ws-a", 2)).toBeUndefined();
    expect(await getDataKey("account", "ws-a", "key-ws-a", 1)).toBeUndefined();

    const payload = await encryptRecordPayload(retrievedDataKey!.key, {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "workspace",
      recordId: "rec-w1",
      keyScope: "workspace",
      workspaceId: "ws-a",
      keyVersion: 1,
    }, new TextEncoder().encode("persistent"));
    const decrypted = await decryptRecordPayload(retrievedDataKey!.key, {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "workspace",
      recordId: "rec-w1",
      workspaceId: "ws-a",
      keyScope: "workspace",
      crypto: payload,
      sync: { mutationId: "mut-1", localRevision: 1 },
    });
    expect(new TextDecoder().decode(decrypted)).toBe("persistent");
  });

  it("persists no passwords, recovery keys, or exported private/data key bytes", async () => {
    const pair = await generateIdentityKeyPair();
    const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    await storeIdentityKey({
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: await importIdentityPrivateKeyPkcs8(pkcs8),
    });
    const rawDataKey = generateDataKeyRaw();
    await storeDataKey({
      scope: "account",
      routeId: "acct-a",
      dataKeyId: "key-acct-a",
      keyVersion: 1,
      key: await importAesGcmKey(rawDataKey, ["encrypt", "decrypt"], false),
    });

    const identityRecords = await readAllRecords("identityKeys");
    const dataRecords = await readAllRecords("dataKeys");
    expect(identityRecords).toHaveLength(1);
    expect(dataRecords).toHaveLength(1);
    expect(Object.keys(identityRecords[0] as object).sort()).toEqual([
      "keyVersion",
      "privateKey",
      "publicKey",
      "userId",
    ]);
    expect(Object.keys(dataRecords[0] as object).sort()).toEqual([
      "dataKeyId",
      "key",
      "keyVersion",
      "routeId",
      "scope",
    ]);
    const identityRecord = identityRecords[0] as { privateKey: CryptoKey };
    const dataRecord = dataRecords[0] as { key: CryptoKey };
    expect(identityRecord.privateKey).toBeInstanceOf(CryptoKey);
    expect(dataRecord.key).toBeInstanceOf(CryptoKey);
    expect(identityRecord.privateKey.extractable).toBe(false);
    expect(dataRecord.key.extractable).toBe(false);
    for (const record of [...identityRecords, ...dataRecords]) {
      for (const forbiddenField of ["raw", "pkcs8", "password", "recoveryKey", "secret", "bytes"]) {
        expect(Object.keys(record)).not.toContain(forbiddenField);
      }
    }
    const allValues: unknown[] = [];
    for (const record of [...identityRecords, ...dataRecords]) {
      expect(collectPrimitiveValues(record, allValues).binaryFound).toBe(false);
    }
    const identityValues: unknown[] = [];
    collectPrimitiveValues(identityRecords[0], identityValues);
    const dataValues: unknown[] = [];
    collectPrimitiveValues(dataRecords[0], dataValues);
    expect(identityValues.filter((value) => typeof value === "string").sort()).toEqual(
      [publicKey, USER_A].sort(),
    );
    expect(dataValues.filter((value) => typeof value === "string").sort()).toEqual(
      ["account", "acct-a", "key-acct-a"].sort(),
    );
    const serializedValues = JSON.stringify(allValues);
    expect(serializedValues).not.toContain(encodeBase64Url(pkcs8));
    expect(serializedValues).not.toContain(encodeBase64Url(rawDataKey));
  });

  it("keeps key material in its own database and never touches FinTracDB", async () => {
    const pair = await generateIdentityKeyPair();
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    await storeIdentityKey({
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: await importIdentityPrivateKeyPkcs8(await exportIdentityPrivateKeyPkcs8(pair.privateKey)),
    });
    expect(KEY_STORE_DB_NAME).toBe("fintrac-key-material");
    const databases = await indexedDB.databases();
    expect(databases.some((database) => database.name === KEY_STORE_DB_NAME)).toBe(true);
    expect(databases.some((database) => database.name === "FinTracDB")).toBe(false);
  });

  it("rejects invalid key algorithms/usages on store and on read", async () => {
    const exportablePair = await generateIdentityKeyPair();
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(exportablePair.publicKey));
    const p384Pair = (await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-384" },
      false,
      ["deriveBits"],
    )) as CryptoKeyPair;
    await expect(storeIdentityKey({
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: p384Pair.privateKey,
    })).rejects.toThrow("invalid-key-material");

    const aes128 = (await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 128 },
      false,
      ["encrypt", "decrypt"],
    )) as CryptoKey;
    await expect(storeDataKey({
      scope: "workspace",
      routeId: "ws-a",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: aes128,
    })).rejects.toThrow("invalid-key-material");

    const encryptOnly = (await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    )) as CryptoKey;
    await expect(storeDataKey({
      scope: "workspace",
      routeId: "ws-a",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: encryptOnly,
    })).rejects.toThrow("invalid-key-material");

    const validPrivate = await importIdentityPrivateKeyPkcs8(
      await exportIdentityPrivateKeyPkcs8(exportablePair.privateKey),
    );
    await storeIdentityKey({ userId: USER_A, publicKey, keyVersion: 1, privateKey: validPrivate });
    await writeRawRecord("identityKeys", {
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: aes128,
    });
    await expect(getIdentityKey(USER_A)).rejects.toThrow("invalid-key-material");

    await storeDataKey({
      scope: "workspace",
      routeId: "ws-a",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: await importAesGcmKey(new Uint8Array(32).fill(9), ["encrypt", "decrypt"], false),
    });
    await writeRawRecord("dataKeys", {
      scope: "workspace",
      routeId: "ws-a",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: aes128,
    });
    await expect(getDataKey("workspace", "ws-a", "key-ws-a", 1)).rejects.toThrow("invalid-key-material");
  });

  it("normalizes malformed stored key records to CryptoOperationError", async () => {
    const pair = await generateIdentityKeyPair();
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    const malformedIdentityRecords = [
      { userId: USER_A, publicKey, keyVersion: 1, privateKey: null },
      { userId: USER_A, publicKey, keyVersion: 1, privateKey: { type: "private", extractable: false, usages: [] } },
      {
        userId: USER_A,
        publicKey,
        keyVersion: 1,
        privateKey: { type: "private", extractable: false, algorithm: { name: "ECDH", namedCurve: "P-256" } },
      },
      {
        userId: USER_A,
        publicKey,
        keyVersion: 1,
        privateKey: { type: "private", extractable: false, algorithm: { name: "ECDH", namedCurve: "P-256" }, usages: "deriveBits" },
      },
    ];
    for (const record of malformedIdentityRecords) {
      await writeRawRecord("identityKeys", record);
      await expect(getIdentityKey(USER_A)).rejects.toMatchObject({
        name: "CryptoOperationError",
        code: "invalid-key-material",
      });
      await expect(getIdentityKey(USER_A)).rejects.toBeInstanceOf(CryptoOperationError);
    }

    const malformedDataRecords = [
      { scope: "workspace", routeId: "ws-a", dataKeyId: "key-ws-a", keyVersion: 1, key: null },
      { scope: "workspace", routeId: "ws-a", dataKeyId: "key-ws-a", keyVersion: 1, key: { type: "secret", extractable: false } },
      {
        scope: "workspace",
        routeId: "ws-a",
        dataKeyId: "key-ws-a",
        keyVersion: 1,
        key: { type: "secret", extractable: false, algorithm: { name: "AES-GCM", length: 256 }, usages: null },
      },
    ];
    for (const record of malformedDataRecords) {
      await writeRawRecord("dataKeys", record);
      await expect(getDataKey("workspace", "ws-a", "key-ws-a", 1)).rejects.toMatchObject({
        name: "CryptoOperationError",
        code: "invalid-key-material",
      });
    }
  });

  it("does not write local/session storage or unexpected IndexedDB databases", async () => {
    const local = installMemoryStorage("localStorage");
    const session = installMemoryStorage("sessionStorage");
    try {
      const pair = await generateIdentityKeyPair();
      const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
      const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
      const rawDataKey = generateDataKeyRaw();
      await storeIdentityKey({
        userId: USER_A,
        publicKey,
        keyVersion: 1,
        privateKey: await importIdentityPrivateKeyPkcs8(pkcs8),
      });
      await storeDataKey({
        scope: "workspace",
        routeId: "ws-a",
        dataKeyId: "key-ws-a",
        keyVersion: 1,
        key: await importAesGcmKey(rawDataKey, ["encrypt", "decrypt"], false),
      });
      expect(local.map.size).toBe(1);
      expect(local.map.get("sentinel")).toBe("keep");
      expect(session.map.size).toBe(1);
      expect(session.map.get("sentinel")).toBe("keep");

      const databases = await indexedDB.databases();
      expect(databases.map((database) => database.name)).toEqual([KEY_STORE_DB_NAME]);
      const databaseRecords = await readAllDatabasesRecords();
      const values: unknown[] = [];
      let binaryFound = false;
      for (const entry of databaseRecords) {
        binaryFound = collectPrimitiveValues(entry.values, values).binaryFound || binaryFound;
      }
      expect(binaryFound).toBe(false);
      const serializedValues = JSON.stringify(values);
      expect(serializedValues).not.toContain(encodeBase64Url(pkcs8));
      expect(serializedValues).not.toContain(encodeBase64Url(rawDataKey));
      expect(local.map.size).toBe(1);
      expect(session.map.size).toBe(1);
    } finally {
      local.restore();
      session.restore();
    }
  });

  it("enforces the single-version identity invariant for a user", async () => {
    const firstPair = await generateIdentityKeyPair();
    const firstPublicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(firstPair.publicKey));
    const firstPrivateKey = await importIdentityPrivateKeyPkcs8(
      await exportIdentityPrivateKeyPkcs8(firstPair.privateKey),
    );
    await storeIdentityKey({
      userId: USER_A,
      publicKey: firstPublicKey,
      keyVersion: 1,
      privateKey: firstPrivateKey,
    });
    // Same version/public key may overwrite (e.g., restored again).
    await expect(storeIdentityKey({
      userId: USER_A,
      publicKey: firstPublicKey,
      keyVersion: 1,
      privateKey: firstPrivateKey,
    })).resolves.toBeUndefined();

    const secondPair = await generateIdentityKeyPair();
    const secondPublicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(secondPair.publicKey));
    const secondPrivateKey = await importIdentityPrivateKeyPkcs8(
      await exportIdentityPrivateKeyPkcs8(secondPair.privateKey),
    );
    await expect(storeIdentityKey({
      userId: USER_A,
      publicKey: secondPublicKey,
      keyVersion: 2,
      privateKey: secondPrivateKey,
    })).rejects.toThrow("identity-key-version-conflict");
    await expect(storeIdentityKey({
      userId: USER_A,
      publicKey: secondPublicKey,
      keyVersion: 1,
      privateKey: secondPrivateKey,
    })).rejects.toThrow("identity-key-version-conflict");
    const retained = await getIdentityKey(USER_A);
    expect(retained?.keyVersion).toBe(1);
    expect(retained?.publicKey).toBe(firstPublicKey);
  });

  it("rejects extractable keys and malformed entries", async () => {
    const exportablePair = await generateIdentityKeyPair();
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(exportablePair.publicKey));
    await expect(storeIdentityKey({
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: exportablePair.privateKey,
    })).rejects.toThrow("extractable-key-rejected");

    const extractableDataKey = await importAesGcmKey(new Uint8Array(32).fill(4), ["encrypt", "decrypt"], true);
    await expect(storeDataKey({
      scope: "workspace",
      routeId: "ws-a",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: extractableDataKey,
    })).rejects.toThrow("extractable-key-rejected");

    const secretKey = await importAesGcmKey(new Uint8Array(32).fill(5), ["encrypt", "decrypt"], false);
    await expect(storeIdentityKey({
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: secretKey,
    })).rejects.toThrow();

    const privateKey = await importIdentityPrivateKeyPkcs8(
      await exportIdentityPrivateKeyPkcs8(exportablePair.privateKey),
    );
    await expect(storeIdentityKey({
      userId: "",
      publicKey,
      keyVersion: 1,
      privateKey,
    })).rejects.toThrow();
    await expect(storeIdentityKey({
      userId: USER_A,
      publicKey: "A".repeat(86) + "B",
      keyVersion: 1,
      privateKey,
    })).rejects.toThrow();
    await expect(storeDataKey({
      scope: "workspace",
      routeId: "",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: secretKey,
    })).rejects.toThrow();
    await expect(getIdentityKey("")).rejects.toThrow();
    await expect(getDataKey("workspace", "", "key", 1)).rejects.toThrow();
  });

  it("clears identity and data keys on explicit sign-out", async () => {
    const pair = await generateIdentityKeyPair();
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    await storeIdentityKey({
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: await importIdentityPrivateKeyPkcs8(await exportIdentityPrivateKeyPkcs8(pair.privateKey)),
    });
    await storeDataKey({
      scope: "workspace",
      routeId: "ws-a",
      dataKeyId: "key-ws-a",
      keyVersion: 1,
      key: await importAesGcmKey(new Uint8Array(32).fill(6), ["encrypt", "decrypt"], false),
    });
    await clearKeyStore();
    expect(await getIdentityKey(USER_A)).toBeUndefined();
    expect(await getDataKey("workspace", "ws-a", "key-ws-a", 1)).toBeUndefined();
  });

  it("does not log key material", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
    ];
    const pair = await generateIdentityKeyPair();
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    await storeIdentityKey({
      userId: USER_A,
      publicKey,
      keyVersion: 1,
      privateKey: await importIdentityPrivateKeyPkcs8(await exportIdentityPrivateKeyPkcs8(pair.privateKey)),
    });
    await getIdentityKey(USER_A);
    await clearKeyStore();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
