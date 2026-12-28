// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { validateDataKeyWrap } from "../../domain/keyMaterial";
import { decodeBase64Url, encodeBase64Url } from "./base64url";
import {
  createDataKeyForOwner,
  generateDataKeyRaw,
  importDataKey,
  unwrapDataKeyForOwner,
  wrapDataKeyForOwner,
  type DataKeyWrapBinding,
} from "./dataKeyWrap";
import {
  encodeIdentityPublicKey,
  exportIdentityPrivateKeyPkcs8,
  exportIdentityPublicKeyRaw,
  generateIdentityKeyPair,
  importIdentityPrivateKeyPkcs8,
} from "./identityKey";
import {
  encodeRecoveryKey,
  generateRecoveryKey,
  unwrapIdentityKeyPkcs8WithPassword,
  unwrapIdentityKeyPkcs8WithRecovery,
  wrapIdentityWithPassword,
  wrapIdentityWithRecovery,
} from "./identityWraps";
import { decryptRecordPayload, encryptRecordPayload, type RecordEncryptMetadata } from "./recordCrypto";

const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";
const binding: DataKeyWrapBinding = {
  recipientUserId: USER_A,
  dataKeyId: "key-ws-a",
  keyVersion: 1,
  scope: "workspace",
  routeId: "ws-a",
};

function flipByte(encoded: string, index = 0): string {
  const bytes = decodeBase64Url(encoded);
  bytes[index] = (bytes[index] as number) ^ 0xff;
  return encodeBase64Url(bytes);
}

async function identityFor(): Promise<{ pkcs8: Uint8Array; pkcs8Import: CryptoKey; publicKey: string }> {
  const pair = await generateIdentityKeyPair();
  const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
  const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
  return { pkcs8, pkcs8Import: await importIdentityPrivateKeyPkcs8(pkcs8), publicKey };
}

describe("ECDH+HKDF data-key wrap", () => {
  it("wraps and unwraps a 256-bit data key for the owner", async () => {
    const owner = await identityFor();
    const rawDataKey = generateDataKeyRaw();
    expect(rawDataKey).toHaveLength(32);
    const wrap = await wrapDataKeyForOwner(rawDataKey, {
      ...binding,
      ownerPublicKey: owner.publicKey,
    });
    expect(validateDataKeyWrap(wrap).ok).toBe(true);
    expect(wrap.algorithmId).toBe("ECDH-P256+HKDF-SHA256+AES-256-GCM");
    expect(wrap.ephemeralPublicKey).toHaveLength(87);

    const unwrapped = await unwrapDataKeyForOwner(wrap, owner.pkcs8Import, binding);
    expect(unwrapped.type).toBe("secret");
    expect(unwrapped.extractable).toBe(false);
    expect(unwrapped.algorithm.name).toBe("AES-GCM");

    const metadata: RecordEncryptMetadata = {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "ledger-entry",
      recordId: "rec-a1",
      keyScope: "account",
      accountId: "acct-a",
      keyVersion: 1,
    };
    const payload = await encryptRecordPayload(unwrapped, {
      ...metadata,
      keyScope: "workspace",
      accountId: undefined,
      workspaceId: "ws-a",
      recordKind: "workspace",
    }, new TextEncoder().encode("synthetic data"));
    const decrypted = await decryptRecordPayload(unwrapped, {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "workspace",
      recordId: "rec-a1",
      workspaceId: "ws-a",
      keyScope: "workspace",
      crypto: payload,
      sync: { mutationId: "mut-1", localRevision: 1 },
    });
    expect(new TextDecoder().decode(decrypted)).toBe("synthetic data");
  });

  it("creates and wraps a nonextractable data key in one combined helper", async () => {
    const owner = await identityFor();
    const created = await createDataKeyForOwner({
      ...binding,
      ownerPublicKey: owner.publicKey,
    });
    expect(created.key.extractable).toBe(false);
    expect(created.key.type).toBe("secret");
    expect(created.key.usages).toEqual(expect.arrayContaining(["encrypt", "decrypt"]));
    expect(validateDataKeyWrap(created.wrap).ok).toBe(true);
    const unwrapped = await unwrapDataKeyForOwner(created.wrap, owner.pkcs8Import, binding);
    expect(unwrapped.extractable).toBe(false);
    const plaintext = new TextEncoder().encode("combined helper data");
    const metadata: RecordEncryptMetadata = {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "ledger-entry",
      recordId: "rec-combined",
      keyScope: "account",
      accountId: "acct-a",
      keyVersion: 1,
    };
    const payload = await encryptRecordPayload(created.key, metadata, plaintext);
    const decrypted = await decryptRecordPayload(unwrapped, {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "ledger-entry",
      recordId: "rec-combined",
      accountId: "acct-a",
      keyScope: "account",
      crypto: payload,
      sync: { mutationId: "mut-combined", localRevision: 1 },
    });
    expect(new TextDecoder().decode(decrypted)).toBe("combined helper data");
    await expect(unwrapDataKeyForOwner(created.wrap, owner.pkcs8Import, {
      ...binding,
      recipientUserId: USER_B,
    })).rejects.toThrow();
  });

  it("uses a fresh ephemeral key, salt, and nonce per wrap", async () => {
    const owner = await identityFor();
    const raw = generateDataKeyRaw();
    const first = await wrapDataKeyForOwner(raw, { ...binding, ownerPublicKey: owner.publicKey });
    const second = await wrapDataKeyForOwner(raw, { ...binding, ownerPublicKey: owner.publicKey });
    expect(first.ephemeralPublicKey).not.toBe(second.ephemeralPublicKey);
    expect(first.salt).not.toBe(second.salt);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("fails closed on tamper, wrong key, and binding changes", async () => {
    const owner = await identityFor();
    const other = await identityFor();
    const raw = generateDataKeyRaw();
    const wrap = await wrapDataKeyForOwner(raw, { ...binding, ownerPublicKey: owner.publicKey });

    await expect(unwrapDataKeyForOwner(wrap, other.pkcs8Import, binding)).rejects.toThrow();
    await expect(unwrapDataKeyForOwner({ ...wrap, ciphertext: flipByte(wrap.ciphertext) }, owner.pkcs8Import, binding)).rejects.toThrow();
    await expect(unwrapDataKeyForOwner({ ...wrap, authTag: flipByte(wrap.authTag) }, owner.pkcs8Import, binding)).rejects.toThrow();
    await expect(unwrapDataKeyForOwner({ ...wrap, nonce: flipByte(wrap.nonce) }, owner.pkcs8Import, binding)).rejects.toThrow();
    await expect(unwrapDataKeyForOwner({ ...wrap, salt: flipByte(wrap.salt) }, owner.pkcs8Import, binding)).rejects.toThrow();
    await expect(unwrapDataKeyForOwner({ ...wrap, ephemeralPublicKey: flipByte(wrap.ephemeralPublicKey, 64) }, owner.pkcs8Import, binding)).rejects.toThrow();

    const wrongBindings: DataKeyWrapBinding[] = [
      { ...binding, recipientUserId: USER_B },
      { ...binding, dataKeyId: "key-ws-b" },
      { ...binding, keyVersion: 2 },
      { ...binding, scope: "account", routeId: "acct-a" },
      { ...binding, routeId: "ws-b" },
    ];
    for (const wrongBinding of wrongBindings) {
      await expect(unwrapDataKeyForOwner(wrap, owner.pkcs8Import, wrongBinding)).rejects.toThrow();
    }
  });

  it("validates inputs before wrapping", async () => {
    const owner = await identityFor();
    await expect(wrapDataKeyForOwner(new Uint8Array(16), { ...binding, ownerPublicKey: owner.publicKey })).rejects.toThrow();
    await expect(wrapDataKeyForOwner(generateDataKeyRaw(), { ...binding, ownerPublicKey: "A".repeat(86) + "B" })).rejects.toThrow();
    await expect(wrapDataKeyForOwner(generateDataKeyRaw(), { ...binding, ownerPublicKey: owner.publicKey, salt: new Uint8Array(4) })).rejects.toThrow();
    await expect(unwrapDataKeyForOwner({ wrapVersion: 2 }, owner.pkcs8Import, binding)).rejects.toThrow();
    await expect(unwrapDataKeyForOwner(null, owner.pkcs8Import, binding)).rejects.toThrow();
    await expect(importDataKey(new Uint8Array(16))).rejects.toThrow();
  });

  it("supports fresh-device restore via password and recovery wraps", async () => {
    const pair = await generateIdentityKeyPair();
    const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    const passwordWrap = await wrapIdentityWithPassword(pkcs8, {
      password: "device password",
      userId: USER_A,
      keyVersion: 1,
      iterations: 100_000,
    });
    const recoveryKey = generateRecoveryKey();
    const recoveryWrap = await wrapIdentityWithRecovery(pkcs8, {
      recoveryKey,
      userId: USER_A,
      keyVersion: 1,
    });
    const rawDataKey = generateDataKeyRaw();
    const dataKeyWrap = await wrapDataKeyForOwner(rawDataKey, {
      ...binding,
      ownerPublicKey: publicKey,
    });
    const recordMetadata: RecordEncryptMetadata = {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "workspace",
      recordId: "rec-w1",
      keyScope: "workspace",
      workspaceId: "ws-a",
      keyVersion: 1,
    };
    const localDataKey = await importDataKey(rawDataKey);
    const payload = await encryptRecordPayload(localDataKey, recordMetadata, new TextEncoder().encode("restore me"));
    const envelope = {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "workspace",
      recordId: "rec-w1",
      workspaceId: "ws-a",
      keyScope: "workspace",
      crypto: payload,
      sync: { mutationId: "mut-1", localRevision: 1 },
    };

    // Fresh device #1: password path.
    const restoredPkcs8Password = await unwrapIdentityKeyPkcs8WithPassword(passwordWrap, "device password", {
      userId: USER_A,
      keyVersion: 1,
    });
    const restoredPrivatePassword = await importIdentityPrivateKeyPkcs8(restoredPkcs8Password);
    expect(restoredPrivatePassword.extractable).toBe(false);
    const restoredKeyPassword = await unwrapDataKeyForOwner(dataKeyWrap, restoredPrivatePassword, binding);
    expect(restoredKeyPassword.extractable).toBe(false);
    expect(new TextDecoder().decode(await decryptRecordPayload(restoredKeyPassword, envelope))).toBe("restore me");

    // Fresh device #2: recovery path independently.
    const restoredPkcs8Recovery = await unwrapIdentityKeyPkcs8WithRecovery(
      recoveryWrap,
      encodeRecoveryKey(recoveryKey),
      { userId: USER_A, keyVersion: 1 },
    );
    const restoredPrivateRecovery = await importIdentityPrivateKeyPkcs8(restoredPkcs8Recovery);
    const restoredKeyRecovery = await unwrapDataKeyForOwner(dataKeyWrap, restoredPrivateRecovery, binding);
    expect(new TextDecoder().decode(await decryptRecordPayload(restoredKeyRecovery, envelope))).toBe("restore me");

    await expect(unwrapIdentityKeyPkcs8WithPassword(passwordWrap, "wrong", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery(recoveryWrap, generateRecoveryKey(), { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
  });

  it("does not log keys or plaintext", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
    ];
    const owner = await identityFor();
    const raw = generateDataKeyRaw();
    const wrap = await wrapDataKeyForOwner(raw, { ...binding, ownerPublicKey: owner.publicKey });
    await unwrapDataKeyForOwner(wrap, owner.pkcs8Import, binding);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
