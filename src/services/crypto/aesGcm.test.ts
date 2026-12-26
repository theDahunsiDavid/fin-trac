// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isCanonicalBase64Url } from "../../domain/keyMaterial";
import { decryptAesGcm, encryptAesGcm, generateAesGcmKey, importAesGcmKey } from "./aesGcm";
import { decodeBase64Url, encodeBase64Url } from "./base64url";

describe("AES-256-GCM helpers", () => {
  it("round-trips and splits Web Crypto ciphertext||tag", async () => {
    const raw = new Uint8Array(32).fill(7);
    const key = await importAesGcmKey(raw, ["encrypt", "decrypt"]);
    expect(key.extractable).toBe(false);
    const plaintext = new TextEncoder().encode('{"amount":42}');
    const aad = new TextEncoder().encode("aad");
    const nonce = new Uint8Array(12).fill(3);

    const fields = await encryptAesGcm(key, plaintext, aad, nonce);
    expect(fields.nonce).toBe(encodeBase64Url(nonce));
    expect(isCanonicalBase64Url(fields.nonce, 12, 12)).toBe(true);
    expect(isCanonicalBase64Url(fields.ciphertext, 1, 1000)).toBe(true);
    expect(isCanonicalBase64Url(fields.authTag, 16, 16)).toBe(true);

    const combined = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
      key,
      plaintext,
    ));
    expect(combined).toHaveLength(plaintext.length + 16);
    expect(decodeBase64Url(fields.ciphertext)).toEqual(combined.slice(0, -16));
    expect(decodeBase64Url(fields.authTag)).toEqual(combined.slice(-16));

    const decrypted = await decryptAesGcm(key, fields, aad);
    expect(new TextDecoder().decode(decrypted)).toBe('{"amount":42}');
  });

  it("uses unique random nonces and ciphertexts", async () => {
    const key = await generateAesGcmKey();
    expect(key.extractable).toBe(false);
    const plaintext = new TextEncoder().encode("same");
    const aad = new TextEncoder().encode("aad");
    const first = await encryptAesGcm(key, plaintext, aad);
    const second = await encryptAesGcm(key, plaintext, aad);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(first.authTag).not.toBe(second.authTag);
  });

  it("fails closed on tampered ciphertext, tag, nonce, AAD, and wrong key", async () => {
    const key = await generateAesGcmKey();
    const otherKey = await generateAesGcmKey();
    const plaintext = new TextEncoder().encode("secret plaintext");
    const aad = new TextEncoder().encode("aad");
    const fields = await encryptAesGcm(key, plaintext, aad);

    const cipherBytes = decodeBase64Url(fields.ciphertext);
    cipherBytes[0] = (cipherBytes[0] as number) ^ 0xff;
    await expect(decryptAesGcm(key, { ...fields, ciphertext: encodeBase64Url(cipherBytes) }, aad)).rejects.toThrow();

    const tagBytes = decodeBase64Url(fields.authTag);
    tagBytes[0] = (tagBytes[0] as number) ^ 0xff;
    await expect(decryptAesGcm(key, { ...fields, authTag: encodeBase64Url(tagBytes) }, aad)).rejects.toThrow();

    const nonceBytes = decodeBase64Url(fields.nonce);
    nonceBytes[0] = (nonceBytes[0] as number) ^ 0xff;
    await expect(decryptAesGcm(key, { ...fields, nonce: encodeBase64Url(nonceBytes) }, aad)).rejects.toThrow();

    await expect(decryptAesGcm(key, fields, new TextEncoder().encode("other-aad"))).rejects.toThrow();
    await expect(decryptAesGcm(otherKey, fields, aad)).rejects.toThrow();
    await expect(decryptAesGcm(key, { ...fields, authTag: "A".repeat(21) + "B" }, aad)).rejects.toThrow();
  });

  it("rejects empty plaintext explicitly", async () => {
    const key = await generateAesGcmKey();
    await expect(encryptAesGcm(key, new Uint8Array(0), new Uint8Array(0))).rejects.toThrow("empty-plaintext");
  });

  it("validates raw key length", async () => {
    await expect(importAesGcmKey(new Uint8Array(16), ["encrypt"])).rejects.toThrow();
    expect(() => encodeBase64Url(new Uint8Array(1))).not.toThrow();
  });
});
