// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  decodeIdentityPublicKey,
  encodeIdentityPublicKey,
  exportIdentityPrivateKeyPkcs8,
  exportIdentityPublicKeyRaw,
  generateIdentityKeyPair,
  importIdentityPrivateKeyPkcs8,
  importIdentityPublicKey,
  importIdentityPublicKeyRaw,
} from "./identityKey";

describe("identity key lifecycle", () => {
  it("generates P-256 ECDH identity keys with raw 65-byte public points", async () => {
    const pair = await generateIdentityKeyPair();
    const publicRaw = await exportIdentityPublicKeyRaw(pair.publicKey);
    expect(publicRaw).toHaveLength(65);
    const publicEncoded = encodeIdentityPublicKey(publicRaw);
    expect(publicEncoded).toHaveLength(87);
    expect(decodeIdentityPublicKey(publicEncoded)).toEqual(publicRaw);
    const importedPublic = await importIdentityPublicKey(publicEncoded);
    expect(importedPublic.type).toBe("public");
    expect(importedPublic.algorithm.name).toBe("ECDH");
    const importedRaw = await importIdentityPublicKeyRaw(publicRaw);
    expect(importedRaw.extractable).toBe(false);
    expect(await exportIdentityPrivateKeyPkcs8(pair.privateKey)).not.toHaveLength(0);
  });

  it("imports restored private keys as nonextractable", async () => {
    const pair = await generateIdentityKeyPair();
    const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
    const restored = await importIdentityPrivateKeyPkcs8(pkcs8);
    expect(restored.extractable).toBe(false);
    expect(restored.type).toBe("private");
    expect(restored.algorithm.name).toBe("ECDH");
    await expect(exportIdentityPrivateKeyPkcs8(restored)).rejects.toThrow();
  });

  it("rejects malformed public keys and private key material", async () => {
    expect(() => encodeIdentityPublicKey(new Uint8Array(64))).toThrow();
    expect(() => decodeIdentityPublicKey("A".repeat(86) + "B")).toThrow();
    expect(() => decodeIdentityPublicKey("A".repeat(86))).toThrow();
    await expect(importIdentityPrivateKeyPkcs8(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    await expect(importIdentityPublicKeyRaw(new Uint8Array(10))).rejects.toThrow();
  });
});
