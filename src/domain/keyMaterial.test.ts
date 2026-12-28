// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  PBKDF2_ITERATIONS_MAX,
  PBKDF2_ITERATIONS_MIN,
  hasCanonicalBase64UrlPadBits,
  isAllowedPbkdf2Iterations,
  isCanonicalBase64Url,
  isPositiveInt32,
  isValidId,
  validateDataKeyBundle,
  validateDataKeyWrap,
  validateIdentityPublicKey,
  validatePasswordWrap,
  validateRecoveryKeyString,
  validateRecoveryWrap,
} from "./keyMaterial";

const NONCE = "A".repeat(16);
const TAG = "A".repeat(22);
const SALT = "A".repeat(22);
const POINT = "A".repeat(87);
const CIPHERTEXT = "AAAA";

function passwordWrap() {
  return {
    wrapVersion: 1,
    algorithmId: "AES-256-GCM",
    keyVersion: 1,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 100_000, salt: SALT },
    nonce: NONCE,
    ciphertext: CIPHERTEXT,
    authTag: TAG,
  };
}

function recoveryWrap() {
  return {
    wrapVersion: 1,
    algorithmId: "AES-256-GCM",
    keyVersion: 1,
    nonce: NONCE,
    ciphertext: CIPHERTEXT,
    authTag: TAG,
  };
}

function dataKeyWrap() {
  return {
    wrapVersion: 1,
    algorithmId: "ECDH-P256+HKDF-SHA256+AES-256-GCM",
    ephemeralPublicKey: POINT,
    salt: SALT,
    nonce: NONCE,
    ciphertext: CIPHERTEXT,
    authTag: TAG,
  };
}

describe("keyMaterial contract validation", () => {
  it("validates opaque IDs", () => {
    expect(isValidId("a")).toBe(true);
    expect(isValidId("a".repeat(128))).toBe(true);
    expect(isValidId("")).toBe(false);
    expect(isValidId("   ")).toBe(false);
    expect(isValidId("\t\n")).toBe(false);
    expect(isValidId("a".repeat(129))).toBe(false);
    expect(isValidId(null)).toBe(false);
    expect(isValidId(123)).toBe(false);
  });

  it("enforces the PBKDF2 iteration bounds", () => {
    expect(PBKDF2_ITERATIONS_MIN).toBe(100_000);
    expect(PBKDF2_ITERATIONS_MAX).toBe(2_000_000);
    expect(isAllowedPbkdf2Iterations(100_000)).toBe(true);
    expect(isAllowedPbkdf2Iterations(2_000_000)).toBe(true);
    expect(isAllowedPbkdf2Iterations(99_999)).toBe(false);
    expect(isAllowedPbkdf2Iterations(2_000_001)).toBe(false);
    expect(isAllowedPbkdf2Iterations(100_000.5)).toBe(false);
  });

  it("validates positive int32 values", () => {
    expect(isPositiveInt32(1)).toBe(true);
    expect(isPositiveInt32(2147483647)).toBe(true);
    expect(isPositiveInt32(0)).toBe(false);
    expect(isPositiveInt32(-1)).toBe(false);
    expect(isPositiveInt32(2147483648)).toBe(false);
    expect(isPositiveInt32(1.5)).toBe(false);
  });

  it("enforces canonical unpadded base64url", () => {
    expect(isCanonicalBase64Url(NONCE, 12, 12)).toBe(true);
    expect(isCanonicalBase64Url("A".repeat(43), 32, 32)).toBe(true);
    expect(hasCanonicalBase64UrlPadBits("A".repeat(22))).toBe(true);
    expect(hasCanonicalBase64UrlPadBits("A".repeat(21) + "Q")).toBe(true);
    expect(hasCanonicalBase64UrlPadBits("A".repeat(21) + "B")).toBe(false);
    expect(hasCanonicalBase64UrlPadBits("A".repeat(86) + "B")).toBe(false);
    expect(hasCanonicalBase64UrlPadBits("A".repeat(86) + "E")).toBe(true);
    expect(isCanonicalBase64Url("AAAA+AAA", 1, 100)).toBe(false);
    expect(isCanonicalBase64Url("AAAA/AAA", 1, 100)).toBe(false);
    expect(isCanonicalBase64Url("AAAA=", 1, 100)).toBe(false);
    expect(isCanonicalBase64Url("A", 1, 100)).toBe(false);
    expect(isCanonicalBase64Url("", 0, 100)).toBe(false);
  });

  it("validates password wraps strictly", () => {
    expect(validatePasswordWrap(passwordWrap()).ok).toBe(true);
    expect(validatePasswordWrap({ ...passwordWrap(), kdf: { ...passwordWrap().kdf, iterations: 99_999 } }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), kdf: { ...passwordWrap().kdf, iterations: 2_000_001 } }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), kdf: { ...passwordWrap().kdf, iterations: 2_000_000 } }).ok).toBe(true);
    expect(validatePasswordWrap({ ...passwordWrap(), wrapVersion: 2 }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), algorithmId: "AES-128-GCM" }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), keyVersion: 0 }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), extra: true }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), nonce: "A".repeat(16) + "B" }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), authTag: "AAAA" }).ok).toBe(false);
    expect(validatePasswordWrap({ ...passwordWrap(), ciphertext: "AAB" }).ok).toBe(false);
    expect(
      validatePasswordWrap({
        ...passwordWrap(),
        kdf: { name: "PBKDF2", hash: "SHA-1", iterations: 100_000, salt: SALT },
      }).ok,
    ).toBe(false);
    expect(
      validatePasswordWrap({
        ...passwordWrap(),
        kdf: { name: "scrypt", hash: "SHA-256", iterations: 100_000, salt: SALT },
      }).ok,
    ).toBe(false);
    expect(
      validatePasswordWrap({
        ...passwordWrap(),
        kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 0, salt: SALT },
      }).ok,
    ).toBe(false);
    expect(
      validatePasswordWrap({
        ...passwordWrap(),
        kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 100_000, salt: "AAAA" },
      }).ok,
    ).toBe(false);
    expect(
      validatePasswordWrap({
        ...passwordWrap(),
        kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 100_000, salt: "B".repeat(22) },
      }).ok,
    ).toBe(false);
    expect(
      validatePasswordWrap({
        ...passwordWrap(),
        kdf: { ...passwordWrap().kdf, extra: 1 },
      }).ok,
    ).toBe(false);
  });

  it("validates recovery wraps strictly", () => {
    expect(validateRecoveryWrap(recoveryWrap()).ok).toBe(true);
    expect(validateRecoveryWrap({ ...recoveryWrap(), extra: 1 }).ok).toBe(false);
    expect(validateRecoveryWrap({ ...recoveryWrap(), kdf: {} }).ok).toBe(false);
    expect(validateRecoveryWrap({ ...recoveryWrap(), keyVersion: 2 }).ok).toBe(true);
    expect(validateRecoveryWrap({ ...recoveryWrap(), nonce: "A".repeat(8) }).ok).toBe(false);
    expect(validateRecoveryWrap({ ...recoveryWrap(), authTag: "A".repeat(21) + "B" }).ok).toBe(false);
  });

  it("validates data-key wraps and bundles strictly", () => {
    expect(validateDataKeyWrap(dataKeyWrap()).ok).toBe(true);
    expect(validateDataKeyWrap({ ...dataKeyWrap(), counter: 1 }).ok).toBe(false);
    expect(validateDataKeyWrap({ ...dataKeyWrap(), algorithmId: "AES-256-GCM" }).ok).toBe(false);
    expect(validateDataKeyWrap({ ...dataKeyWrap(), ephemeralPublicKey: "A".repeat(86) + "B" }).ok).toBe(false);
    expect(validateDataKeyWrap({ ...dataKeyWrap(), salt: "B".repeat(22) }).ok).toBe(false);
    expect(validateDataKeyWrap({ ...dataKeyWrap(), nonce: "AAAA" }).ok).toBe(false);
    expect(validateDataKeyWrap({ ...dataKeyWrap(), ciphertext: "AAB" }).ok).toBe(false);
    expect(validateDataKeyWrap({ ...dataKeyWrap(), authTag: "AAAA" }).ok).toBe(false);

    const bundle = { dataKeyId: "key-1", keyVersion: 1, wrap: dataKeyWrap() };
    expect(validateDataKeyBundle(bundle).ok).toBe(true);
    expect(validateDataKeyBundle({ ...bundle, dataKeyId: "" }).ok).toBe(false);
    expect(validateDataKeyBundle({ ...bundle, keyVersion: 0 }).ok).toBe(false);
    expect(validateDataKeyBundle({ ...bundle, wrap: { ...dataKeyWrap(), extra: 1 } }).ok).toBe(false);
    expect(validateDataKeyBundle({ ...bundle, extra: 1 }).ok).toBe(false);
  });

  it("validates public identity and recovery key encodings", () => {
    expect(validateIdentityPublicKey(POINT).ok).toBe(true);
    expect(validateIdentityPublicKey("A".repeat(86) + "B").ok).toBe(false);
    expect(validateIdentityPublicKey("A".repeat(86)).ok).toBe(false);
    expect(validateRecoveryKeyString("A".repeat(43)).ok).toBe(true);
    expect(validateRecoveryKeyString("A".repeat(42) + "B").ok).toBe(false);
    expect(validateRecoveryKeyString("A".repeat(42)).ok).toBe(false);
  });
});
