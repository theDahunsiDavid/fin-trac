import {
  isPositiveInt32,
  isValidId,
  validatePasswordWrap,
  validateRecoveryKeyString,
  validateRecoveryWrap,
  type PasswordWrap,
  type RecoveryWrap,
} from "../../domain/keyMaterial";
import { decryptAesGcm, encryptAesGcm, importAesGcmKey } from "./aesGcm";
import { decodeBase64Url, encodeBase64Url, randomBytes, zeroizeBytes } from "./base64url";
import { CryptoOperationError } from "./errors";

const NONCE_BYTES = 12;
const SALT_MIN_BYTES = 16;
const SALT_MAX_BYTES = 1024;
const RECOVERY_KEY_BYTES = 32;
const PASSWORD_WRAP_ALGORITHM = "AES-256-GCM";
const KDF_NAME = "PBKDF2";
const KDF_HASH = "SHA-256";

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new CryptoOperationError("webcrypto-unavailable");
  return subtle;
}

function getEncoder(): TextEncoder {
  return new TextEncoder();
}

export interface IdentityBinding {
  userId: string;
  keyVersion: number;
}

function requireBinding(binding: IdentityBinding): void {
  if (!isValidId(binding.userId)) throw new CryptoOperationError("invalid-binding");
  if (!isPositiveInt32(binding.keyVersion)) throw new CryptoOperationError("invalid-binding");
}

function passwordAadBytes(input: {
  userId: string;
  keyVersion: number;
  iterations: number;
  salt: string;
}): Uint8Array {
  return getEncoder().encode(
    JSON.stringify({
      type: "fintrac-identity-wrap-aad",
      aadVersion: 1,
      purpose: "password",
      wrapVersion: 1,
      userId: input.userId,
      keyVersion: input.keyVersion,
      algorithmId: PASSWORD_WRAP_ALGORITHM,
      kdf: {
        name: KDF_NAME,
        hash: KDF_HASH,
        iterations: input.iterations,
        salt: input.salt,
      },
    }),
  );
}

function recoveryAadBytes(input: IdentityBinding): Uint8Array {
  return getEncoder().encode(
    JSON.stringify({
      type: "fintrac-identity-wrap-aad",
      aadVersion: 1,
      purpose: "recovery",
      wrapVersion: 1,
      userId: input.userId,
      keyVersion: input.keyVersion,
      algorithmId: "AES-256-GCM",
    }),
  );
}

async function derivePasswordKek(
  passwordBytes: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey("raw", passwordBytes, "PBKDF2", false, [
    "deriveKey",
  ]);
  return subtle.deriveKey(
    { name: "PBKDF2", hash: KDF_HASH, salt, iterations },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

export interface PasswordWrapOptions extends IdentityBinding {
  password: string;
  iterations: number;
  salt?: Uint8Array;
  nonce?: Uint8Array;
}

export async function wrapIdentityWithPassword(
  privateKeyPkcs8: Uint8Array,
  options: PasswordWrapOptions,
): Promise<PasswordWrap> {
  requireBinding(options);
  if (typeof options.password !== "string") throw new CryptoOperationError("invalid-password");
  if (!isPositiveInt32(options.iterations)) throw new CryptoOperationError("invalid-iterations");
  if (privateKeyPkcs8.length === 0) throw new CryptoOperationError("invalid-identity-key");

  const salt = options.salt === undefined ? randomBytes(SALT_MIN_BYTES) : new Uint8Array(options.salt);
  if (salt.length < SALT_MIN_BYTES || salt.length > SALT_MAX_BYTES) {
    throw new CryptoOperationError("invalid-salt");
  }
  const nonce = options.nonce === undefined ? randomBytes(NONCE_BYTES) : new Uint8Array(options.nonce);
  if (nonce.length !== NONCE_BYTES) throw new CryptoOperationError("invalid-nonce");

  const saltEncoded = encodeBase64Url(salt);
  const passwordBytes = getEncoder().encode(options.password);
  try {
    const kek = await derivePasswordKek(passwordBytes, salt, options.iterations, ["encrypt"]);
    const aad = passwordAadBytes({
      userId: options.userId,
      keyVersion: options.keyVersion,
      iterations: options.iterations,
      salt: saltEncoded,
    });
    const fields = await encryptAesGcm(kek, privateKeyPkcs8, aad, nonce);
    return {
      wrapVersion: 1,
      algorithmId: PASSWORD_WRAP_ALGORITHM,
      keyVersion: options.keyVersion,
      kdf: {
        name: KDF_NAME,
        hash: KDF_HASH,
        iterations: options.iterations,
        salt: saltEncoded,
      },
      nonce: fields.nonce,
      ciphertext: fields.ciphertext,
      authTag: fields.authTag,
    };
  } finally {
    zeroizeBytes(passwordBytes);
  }
}

export async function unwrapIdentityKeyPkcs8WithPassword(
  wrapValue: unknown,
  password: string,
  binding: IdentityBinding,
): Promise<Uint8Array> {
  requireBinding(binding);
  const validated = validatePasswordWrap(wrapValue);
  if (!validated.ok) throw new CryptoOperationError("invalid-wrap");
  const wrap = validated.value;
  if (wrap.keyVersion !== binding.keyVersion) throw new CryptoOperationError("wrap-binding-mismatch");
  if (typeof password !== "string") throw new CryptoOperationError("invalid-password");

  const salt = decodeBase64Url(wrap.kdf.salt);
  const passwordBytes = getEncoder().encode(password);
  try {
    const kek = await derivePasswordKek(passwordBytes, salt, wrap.kdf.iterations, ["decrypt"]);
    const aad = passwordAadBytes({
      userId: binding.userId,
      keyVersion: binding.keyVersion,
      iterations: wrap.kdf.iterations,
      salt: wrap.kdf.salt,
    });
    return await decryptAesGcm(kek, wrap, aad);
  } finally {
    zeroizeBytes(passwordBytes);
  }
}

export function generateRecoveryKey(): Uint8Array {
  return randomBytes(RECOVERY_KEY_BYTES);
}

export function encodeRecoveryKey(bytes: Uint8Array): string {
  if (bytes.length !== RECOVERY_KEY_BYTES) throw new CryptoOperationError("invalid-recovery-key");
  return encodeBase64Url(bytes);
}

export function decodeRecoveryKey(value: string): Uint8Array {
  const validated = validateRecoveryKeyString(value);
  if (!validated.ok) throw new CryptoOperationError("invalid-recovery-key");
  return decodeBase64Url(validated.value);
}

export interface RecoveryWrapOptions extends IdentityBinding {
  recoveryKey: Uint8Array;
  nonce?: Uint8Array;
}

export async function wrapIdentityWithRecovery(
  privateKeyPkcs8: Uint8Array,
  options: RecoveryWrapOptions,
): Promise<RecoveryWrap> {
  requireBinding(options);
  if (privateKeyPkcs8.length === 0) throw new CryptoOperationError("invalid-identity-key");
  if (options.recoveryKey.length !== RECOVERY_KEY_BYTES) {
    throw new CryptoOperationError("invalid-recovery-key");
  }
  const nonce = options.nonce === undefined ? randomBytes(NONCE_BYTES) : new Uint8Array(options.nonce);
  if (nonce.length !== NONCE_BYTES) throw new CryptoOperationError("invalid-nonce");
  const key = await importAesGcmKey(options.recoveryKey, ["encrypt"], false);
  const aad = recoveryAadBytes(options);
  const fields = await encryptAesGcm(key, privateKeyPkcs8, aad, nonce);
  return {
    wrapVersion: 1,
    algorithmId: "AES-256-GCM",
    keyVersion: options.keyVersion,
    nonce: fields.nonce,
    ciphertext: fields.ciphertext,
    authTag: fields.authTag,
  };
}

export async function unwrapIdentityKeyPkcs8WithRecovery(
  wrapValue: unknown,
  recoveryKey: Uint8Array | string,
  binding: IdentityBinding,
): Promise<Uint8Array> {
  requireBinding(binding);
  const validated = validateRecoveryWrap(wrapValue);
  if (!validated.ok) throw new CryptoOperationError("invalid-wrap");
  const wrap = validated.value;
  if (wrap.keyVersion !== binding.keyVersion) throw new CryptoOperationError("wrap-binding-mismatch");
  const recoveryBytes =
    typeof recoveryKey === "string" ? decodeRecoveryKey(recoveryKey) : new Uint8Array(recoveryKey);
  if (recoveryBytes.length !== RECOVERY_KEY_BYTES) {
    throw new CryptoOperationError("invalid-recovery-key");
  }
  const key = await importAesGcmKey(recoveryBytes, ["decrypt"], false);
  const aad = recoveryAadBytes(binding);
  return decryptAesGcm(key, wrap, aad);
}

export interface PasswordRewrapInput extends IdentityBinding {
  newPassword: string;
  iterations: number;
  salt?: Uint8Array;
  nonce?: Uint8Array;
}

export async function rewrapPasswordWrapFromPassword(
  input: PasswordRewrapInput & { currentPasswordWrap: unknown; oldPassword: string },
): Promise<PasswordWrap> {
  const privateKeyPkcs8 = await unwrapIdentityKeyPkcs8WithPassword(
    input.currentPasswordWrap,
    input.oldPassword,
    { userId: input.userId, keyVersion: input.keyVersion },
  );
  try {
    return await wrapIdentityWithPassword(privateKeyPkcs8, {
      password: input.newPassword,
      userId: input.userId,
      keyVersion: input.keyVersion,
      iterations: input.iterations,
      salt: input.salt,
      nonce: input.nonce,
    });
  } finally {
    zeroizeBytes(privateKeyPkcs8);
  }
}

export async function rewrapPasswordWrapFromRecovery(
  input: PasswordRewrapInput & { currentRecoveryWrap: unknown; recoveryKey: Uint8Array | string },
): Promise<PasswordWrap> {
  const privateKeyPkcs8 = await unwrapIdentityKeyPkcs8WithRecovery(
    input.currentRecoveryWrap,
    input.recoveryKey,
    { userId: input.userId, keyVersion: input.keyVersion },
  );
  try {
    return await wrapIdentityWithPassword(privateKeyPkcs8, {
      password: input.newPassword,
      userId: input.userId,
      keyVersion: input.keyVersion,
      iterations: input.iterations,
      salt: input.salt,
      nonce: input.nonce,
    });
  } finally {
    zeroizeBytes(privateKeyPkcs8);
  }
}

export interface Pbkdf2CalibrationOptions {
  targetMs?: number;
  probeIterations?: number;
  minIterations?: number;
  maxIterations?: number;
}

/**
 * Browser calibration hook. Run on the target device/browser (target ~250 ms)
 * and persist/store the returned iteration count in the password wrap; do not
 * assume a universal work factor. Unit tests use low-iteration fixtures.
 */
export async function calibratePbkdf2Iterations(
  options: Pbkdf2CalibrationOptions = {},
): Promise<number> {
  const targetMs = options.targetMs ?? 250;
  const probeIterations = options.probeIterations ?? 50000;
  const minIterations = options.minIterations ?? 1000;
  const maxIterations = options.maxIterations ?? 5000000;
  if (!Number.isFinite(targetMs) || targetMs <= 0) {
    throw new CryptoOperationError("invalid-calibration-target");
  }
  if (!isPositiveInt32(probeIterations) || !isPositiveInt32(minIterations)) {
    throw new CryptoOperationError("invalid-calibration-bounds");
  }
  if (!isPositiveInt32(maxIterations) || maxIterations < minIterations) {
    throw new CryptoOperationError("invalid-calibration-bounds");
  }

  const passwordBytes = getEncoder().encode("calibration-password");
  const salt = randomBytes(SALT_MIN_BYTES);
  try {
    const start = performance.now();
    await derivePasswordKek(passwordBytes, salt, probeIterations, ["encrypt"]);
    const elapsedMs = Math.max(performance.now() - start, 0.001);
    const scaled = Math.round((probeIterations * targetMs) / elapsedMs);
    const clamped = Math.min(maxIterations, Math.max(minIterations, scaled));
    return Math.max(1, Math.min(2147483647, Math.round(clamped)));
  } finally {
    zeroizeBytes(passwordBytes);
  }
}
