// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  validatePasswordWrap,
  validateRecoveryKeyString,
  validateRecoveryWrap,
} from "../../domain/keyMaterial";
import { decodeBase64Url, encodeBase64Url } from "./base64url";
import {
  exportIdentityPrivateKeyPkcs8,
  generateIdentityKeyPair,
} from "./identityKey";
import {
  calibratePbkdf2Iterations,
  createIdentityKeyMaterial,
  decodeRecoveryKey,
  encodeRecoveryKey,
  generateRecoveryKey,
  restoreIdentityPrivateKeyWithPassword,
  restoreIdentityPrivateKeyWithRecovery,
  rewrapPasswordWrapFromPassword,
  rewrapPasswordWrapFromRecovery,
  unwrapIdentityKeyPkcs8WithPassword,
  unwrapIdentityKeyPkcs8WithRecovery,
  wrapIdentityWithPassword,
  wrapIdentityWithRecovery,
} from "./identityWraps";

const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";
const ITERATIONS = 100_000;

function flipFirstByte(encoded: string): string {
  const bytes = decodeBase64Url(encoded);
  bytes[0] = (bytes[0] as number) ^ 0xff;
  return encodeBase64Url(bytes);
}

let identityPkcs8: Uint8Array;

beforeAll(async () => {
  const pair = await generateIdentityKeyPair();
  identityPkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
});

describe("password identity wrap", () => {
  it("wraps and unwraps the PKCS#8 identity key with exact KDF metadata", async () => {
    const wrap = await wrapIdentityWithPassword(identityPkcs8, {
      password: "correct horse battery staple",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    const validated = validatePasswordWrap(wrap);
    expect(validated.ok).toBe(true);
    expect(wrap.wrapVersion).toBe(1);
    expect(wrap.algorithmId).toBe("AES-256-GCM");
    expect(wrap.keyVersion).toBe(1);
    expect(wrap.kdf).toMatchObject({ name: "PBKDF2", hash: "SHA-256", iterations: ITERATIONS });
    expect(wrap.nonce).toHaveLength(16);
    expect(wrap.authTag).toHaveLength(22);
    expect(JSON.stringify(wrap)).not.toContain("correct horse");

    const unwrapped = await unwrapIdentityKeyPkcs8WithPassword(wrap, "correct horse battery staple", {
      userId: USER_A,
      keyVersion: 1,
    });
    expect(unwrapped).toEqual(identityPkcs8);
  });

  it("uses fresh salt and nonce per wrap", async () => {
    const first = await wrapIdentityWithPassword(identityPkcs8, {
      password: "same password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    const second = await wrapIdentityWithPassword(identityPkcs8, {
      password: "same password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    expect(first.kdf.salt).not.toBe(second.kdf.salt);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("does not trim or normalize the password", async () => {
    const wrapped = await wrapIdentityWithPassword(identityPkcs8, {
      password: " pass ",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    expect(await unwrapIdentityKeyPkcs8WithPassword(wrapped, " pass ", { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
    await expect(unwrapIdentityKeyPkcs8WithPassword(wrapped, "pass", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword(wrapped, " pass", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    const unicode = await wrapIdentityWithPassword(identityPkcs8, {
      password: "päss🔐",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    expect(await unwrapIdentityKeyPkcs8WithPassword(unicode, "päss🔐", { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
  });

  it("fails closed on wrong password, tamper, and binding changes", async () => {
    const wrap = await wrapIdentityWithPassword(identityPkcs8, {
      password: "right password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    await expect(unwrapIdentityKeyPkcs8WithPassword(wrap, "wrong password", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword(wrap, "right password", { userId: USER_B, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword(wrap, "right password", { userId: USER_A, keyVersion: 2 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword({ ...wrap, ciphertext: flipFirstByte(wrap.ciphertext) }, "right password", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword({ ...wrap, authTag: flipFirstByte(wrap.authTag) }, "right password", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword({ ...wrap, nonce: flipFirstByte(wrap.nonce) }, "right password", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword({ ...wrap, kdf: { ...wrap.kdf, iterations: 999 } }, "right password", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithPassword({ ...wrap, extra: 1 }, "right password", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
  });

  it("rejects invalid wrap construction inputs", async () => {
    for (const iterations of [0, 1, 99_999, 2_000_001]) {
      await expect(wrapIdentityWithPassword(identityPkcs8, {
        password: "x",
        userId: USER_A,
        keyVersion: 1,
        iterations,
      })).rejects.toThrow();
    }
    await expect(wrapIdentityWithPassword(identityPkcs8, {
      password: "x",
      userId: USER_A,
      keyVersion: 1,
      iterations: 100_000,
    })).resolves.toMatchObject({ kdf: { iterations: 100_000 } });
    await expect(wrapIdentityWithPassword(identityPkcs8, {
      password: "x",
      userId: "",
      keyVersion: 1,
      iterations: ITERATIONS,
    })).rejects.toThrow();
    await expect(wrapIdentityWithPassword(identityPkcs8, {
      password: "x",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
      salt: new Uint8Array(4),
    })).rejects.toThrow();
  });
});

describe("recovery identity wrap", () => {
  it("generates a 32-byte recovery key and wraps/unwraps with bytes or encoded key", async () => {
    const recoveryKey = generateRecoveryKey();
    expect(recoveryKey).toHaveLength(32);
    const encoded = encodeRecoveryKey(recoveryKey);
    expect(encoded).toHaveLength(43);
    expect(validateRecoveryKeyString(encoded).ok).toBe(true);
    expect(decodeRecoveryKey(encoded)).toEqual(recoveryKey);

    const wrap = await wrapIdentityWithRecovery(identityPkcs8, {
      recoveryKey,
      userId: USER_A,
      keyVersion: 1,
    });
    expect(validateRecoveryWrap(wrap).ok).toBe(true);
    expect(wrap.keyVersion).toBe(1);
    expect(JSON.stringify(wrap)).not.toContain(encoded);

    expect(await unwrapIdentityKeyPkcs8WithRecovery(wrap, recoveryKey, { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
    expect(await unwrapIdentityKeyPkcs8WithRecovery(wrap, encoded, { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
  });

  it("fails closed on wrong key, tamper, and binding changes", async () => {
    const recoveryKey = generateRecoveryKey();
    const otherKey = generateRecoveryKey();
    const wrap = await wrapIdentityWithRecovery(identityPkcs8, {
      recoveryKey,
      userId: USER_A,
      keyVersion: 1,
    });
    await expect(unwrapIdentityKeyPkcs8WithRecovery(wrap, otherKey, { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery(wrap, recoveryKey, { userId: USER_B, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery(wrap, recoveryKey, { userId: USER_A, keyVersion: 2 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery({ ...wrap, ciphertext: flipFirstByte(wrap.ciphertext) }, recoveryKey, { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery({ ...wrap, authTag: flipFirstByte(wrap.authTag) }, recoveryKey, { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery({ ...wrap, nonce: flipFirstByte(wrap.nonce) }, recoveryKey, { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery(wrap, new Uint8Array(16), { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery(wrap, "not-a-key", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
  });
});

describe("password rewrap", () => {
  it("re-encrypts the same identity plaintext, invalidates the old password, and preserves recovery", async () => {
    const initial = await wrapIdentityWithPassword(identityPkcs8, {
      password: "old password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    const recoveryKey = generateRecoveryKey();
    const recovery = await wrapIdentityWithRecovery(identityPkcs8, {
      recoveryKey,
      userId: USER_A,
      keyVersion: 1,
    });

    const rewrapped = await rewrapPasswordWrapFromPassword({
      currentPasswordWrap: initial,
      oldPassword: "old password",
      newPassword: "new password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    expect(validatePasswordWrap(rewrapped).ok).toBe(true);
    expect(rewrapped.kdf.salt).not.toBe(initial.kdf.salt);
    expect(rewrapped.nonce).not.toBe(initial.nonce);
    expect(rewrapped.ciphertext).not.toBe(initial.ciphertext);
    expect(JSON.stringify(rewrapped)).not.toContain("new password");

    await expect(unwrapIdentityKeyPkcs8WithPassword(rewrapped, "old password", { userId: USER_A, keyVersion: 1 })).rejects.toThrow();
    expect(await unwrapIdentityKeyPkcs8WithPassword(rewrapped, "new password", { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
    expect(await unwrapIdentityKeyPkcs8WithRecovery(recovery, recoveryKey, { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
    await expect(rewrapPasswordWrapFromPassword({
      currentPasswordWrap: initial,
      oldPassword: "wrong old password",
      newPassword: "new password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    })).rejects.toThrow();
  });

  it("rewraps from recovery after password reset", async () => {
    const recoveryKey = generateRecoveryKey();
    const recovery = await wrapIdentityWithRecovery(identityPkcs8, {
      recoveryKey,
      userId: USER_A,
      keyVersion: 1,
    });
    const freshPassword = await rewrapPasswordWrapFromRecovery({
      currentRecoveryWrap: recovery,
      recoveryKey: encodeRecoveryKey(recoveryKey),
      newPassword: "reset password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    expect(validatePasswordWrap(freshPassword).ok).toBe(true);
    expect(await unwrapIdentityKeyPkcs8WithPassword(freshPassword, "reset password", { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
    expect(await unwrapIdentityKeyPkcs8WithRecovery(recovery, recoveryKey, { userId: USER_A, keyVersion: 1 })).toEqual(identityPkcs8);
    await expect(rewrapPasswordWrapFromRecovery({
      currentRecoveryWrap: recovery,
      recoveryKey: generateRecoveryKey(),
      newPassword: "reset password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    })).rejects.toThrow();
  });
});

describe("PBKDF2 bounds and calibration hook", () => {
  it("rejects excessive iterations before PBKDF2 derivation begins", async () => {
    const validWrap = await wrapIdentityWithPassword(identityPkcs8, {
      password: "bounds password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    for (const iterations of [99_999, 2_000_001]) {
      expect(validatePasswordWrap({ ...validWrap, kdf: { ...validWrap.kdf, iterations } }).ok).toBe(false);
      const deriveKeySpy = vi.spyOn(globalThis.crypto.subtle, "deriveKey");
      try {
        await expect(unwrapIdentityKeyPkcs8WithPassword(
          { ...validWrap, kdf: { ...validWrap.kdf, iterations } },
          "bounds password",
          { userId: USER_A, keyVersion: 1 },
        )).rejects.toThrow();
        expect(deriveKeySpy).not.toHaveBeenCalled();
      } finally {
        deriveKeySpy.mockRestore();
      }
    }
  });

  it("returns an iterations count within production bounds based on target latency", async () => {
    const iterations = await calibratePbkdf2Iterations({
      targetMs: 2,
      probeIterations: 1000,
    });
    expect(Number.isInteger(iterations)).toBe(true);
    expect(iterations).toBeGreaterThanOrEqual(100_000);
    expect(iterations).toBeLessThanOrEqual(2_000_000);
    await expect(calibratePbkdf2Iterations({ targetMs: 0 })).rejects.toThrow();
    await expect(calibratePbkdf2Iterations({ probeIterations: 0 })).rejects.toThrow();
    await expect(calibratePbkdf2Iterations({ probeIterations: 2_000_001 })).rejects.toThrow();
    await expect(calibratePbkdf2Iterations({ minIterations: 1 })).rejects.toThrow();
    await expect(calibratePbkdf2Iterations({ minIterations: 2_000_000, maxIterations: 100_000 })).rejects.toThrow();
  });

  it("creates and restores identity keys with combined zeroizing helpers", async () => {
    const recoveryKey = generateRecoveryKey();
    const fresh = await createIdentityKeyMaterial({
      password: "fresh password",
      recoveryKey,
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    expect(fresh.privateKey.extractable).toBe(false);
    expect(validatePasswordWrap(fresh.passwordWrap).ok).toBe(true);
    expect(validateRecoveryWrap(fresh.recoveryWrap).ok).toBe(true);
    const restoredPassword = await restoreIdentityPrivateKeyWithPassword(
      fresh.passwordWrap,
      "fresh password",
      { userId: USER_A, keyVersion: 1 },
    );
    expect(restoredPassword.extractable).toBe(false);
    const restoredRecovery = await restoreIdentityPrivateKeyWithRecovery(
      fresh.recoveryWrap,
      encodeRecoveryKey(recoveryKey),
      { userId: USER_A, keyVersion: 1 },
    );
    expect(restoredRecovery.extractable).toBe(false);
  });

  it("does not log secrets during wrap/unwrap operations", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
    ];
    const wrap = await wrapIdentityWithPassword(identityPkcs8, {
      password: "no-logs-password",
      userId: USER_A,
      keyVersion: 1,
      iterations: ITERATIONS,
    });
    await unwrapIdentityKeyPkcs8WithPassword(wrap, "no-logs-password", { userId: USER_A, keyVersion: 1 });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
