// @vitest-environment node
// src/test/setup.ts already installs fake-indexeddb globally for this test environment.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importAesGcmKey } from "./aesGcm";
import { encodeBase64Url } from "./base64url";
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
    const serialized = JSON.stringify([
      ...identityRecords.map((record) => Object.keys(record)),
      ...dataRecords.map((record) => Object.keys(record)),
    ]);
    expect(serialized).not.toContain(encodeBase64Url(pkcs8));
    expect(serialized).not.toContain(encodeBase64Url(rawDataKey));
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
