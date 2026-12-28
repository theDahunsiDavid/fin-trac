import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result.js";

export const WRAP_VERSION = 1 as const;

export const PASSWORD_WRAP_ALGORITHM = "AES-256-GCM" as const;
export const RECOVERY_WRAP_ALGORITHM = "AES-256-GCM" as const;
export const DATA_KEY_WRAP_ALGORITHM = "ECDH-P256+HKDF-SHA256+AES-256-GCM" as const;

export interface PasswordKdf {
  name: "PBKDF2";
  hash: "SHA-256";
  iterations: number;
  salt: string;
}

export interface PasswordWrap {
  wrapVersion: 1;
  algorithmId: typeof PASSWORD_WRAP_ALGORITHM;
  keyVersion: number;
  kdf: PasswordKdf;
  nonce: string;
  ciphertext: string;
  authTag: string;
}

export interface RecoveryWrap {
  wrapVersion: 1;
  algorithmId: typeof RECOVERY_WRAP_ALGORITHM;
  keyVersion: number;
  nonce: string;
  ciphertext: string;
  authTag: string;
}

export interface DataKeyWrap {
  wrapVersion: 1;
  algorithmId: typeof DATA_KEY_WRAP_ALGORITHM;
  ephemeralPublicKey: string;
  salt: string;
  nonce: string;
  ciphertext: string;
  authTag: string;
}

export interface DataKeyBundle {
  dataKeyId: string;
  keyVersion: number;
  wrap: DataKeyWrap;
}

const MAX_INT32 = 2147483647;
const MAX_CIPHERTEXT_BYTES = 4096;
const MAX_SALT_BYTES = 1024;

export const NONCE_BYTES = 12;
export const AUTH_TAG_BYTES = 16;
export const SALT_MIN_BYTES = 16;
export const PUBLIC_KEY_BYTES = 65;
export const RECOVERY_KEY_BYTES = 32;

export const PBKDF2_ITERATIONS_MIN = 100_000;
export const PBKDF2_ITERATIONS_MAX = 2_000_000;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidId(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  const length = Array.from(value).length;
  return length >= 1 && length <= 128;
}

export function isAllowedPbkdf2Iterations(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= PBKDF2_ITERATIONS_MIN &&
    value <= PBKDF2_ITERATIONS_MAX
  );
}

export function isPositiveInt32(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= MAX_INT32
  );
}

/**
 * Unpadded base64url canonicality: the final character may only carry zero pad bits.
 * Mirrors private.has_canonical_pad_bits() in the SQL migrations.
 */
export function hasCanonicalBase64UrlPadBits(value: string): boolean {
  const remainder = value.length % 4;
  const last = value[value.length - 1];
  if (remainder === 0) return true;
  if (remainder === 2) return "AQgw".includes(last);
  if (remainder === 3) return "AEIMQUYcgkosw048".includes(last);
  return false;
}

export function base64UrlByteLength(value: string): number {
  return Math.floor((value.length * 3) / 4);
}

export function isCanonicalBase64Url(
  value: unknown,
  minBytes: number,
  maxBytes: number,
): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const remainder = value.length % 4;
  if (remainder === 1) return false;
  if (!hasCanonicalBase64UrlPadBits(value)) return false;
  const bytes = base64UrlByteLength(value);
  return bytes >= minBytes && bytes <= maxBytes;
}

function checkExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  issues: DomainIssue[],
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) {
      issues.push(makeIssue("unknown-field", `Field "${key}" is not allowed.`, `${path}.${key}`));
    }
  }
  for (const key of allowed) {
    if (!(key in value)) {
      issues.push(makeIssue("missing-field", `Field "${key}" is required.`, `${path}.${key}`));
    }
  }
}

function addFieldIssue(issues: DomainIssue[], code: string, path: string, message: string): void {
  issues.push(makeIssue(code, message, path));
}

export function validatePasswordWrap(value: unknown): DomainResult<PasswordWrap> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-wrap", "Password wrap must be an object.", "passwordWrap")],
    };
  }
  const issues: DomainIssue[] = [];
  const path = "passwordWrap";
  checkExactKeys(
    value,
    ["wrapVersion", "algorithmId", "keyVersion", "kdf", "nonce", "ciphertext", "authTag"],
    path,
    issues,
  );
  if (value.wrapVersion !== WRAP_VERSION) {
    addFieldIssue(issues, "invalid-wrap-version", `${path}.wrapVersion`, "Unsupported password wrap version.");
  }
  if (value.algorithmId !== PASSWORD_WRAP_ALGORITHM) {
    addFieldIssue(issues, "invalid-wrap-algorithm", `${path}.algorithmId`, "Unsupported password wrap algorithm.");
  }
  if (!isPositiveInt32(value.keyVersion)) {
    addFieldIssue(issues, "invalid-key-version", `${path}.keyVersion`, "Key version must be a positive int32.");
  }

  const kdf = value.kdf;
  if (!isPlainObject(kdf)) {
    addFieldIssue(issues, "invalid-kdf", `${path}.kdf`, "KDF parameters must be an object.");
  } else {
    checkExactKeys(kdf, ["name", "hash", "iterations", "salt"], `${path}.kdf`, issues);
    if (kdf.name !== "PBKDF2") {
      addFieldIssue(issues, "invalid-kdf", `${path}.kdf.name`, "KDF must be PBKDF2.");
    }
    if (kdf.hash !== "SHA-256") {
      addFieldIssue(issues, "invalid-kdf", `${path}.kdf.hash`, "KDF hash must be SHA-256.");
    }
    if (!isAllowedPbkdf2Iterations(kdf.iterations)) {
      addFieldIssue(
        issues,
        "invalid-kdf",
        `${path}.kdf.iterations`,
        `KDF iterations must be between ${PBKDF2_ITERATIONS_MIN} and ${PBKDF2_ITERATIONS_MAX}.`,
      );
    }
    if (!isCanonicalBase64Url(kdf.salt, SALT_MIN_BYTES, MAX_SALT_BYTES)) {
      addFieldIssue(issues, "invalid-kdf", `${path}.kdf.salt`, "KDF salt must be canonical base64url of at least 16 bytes.");
    }
  }
  if (!isCanonicalBase64Url(value.nonce, NONCE_BYTES, NONCE_BYTES)) {
    addFieldIssue(issues, "invalid-nonce", `${path}.nonce`, "Nonce must be canonical base64url of 12 bytes.");
  }
  if (!isCanonicalBase64Url(value.ciphertext, 1, MAX_CIPHERTEXT_BYTES)) {
    addFieldIssue(issues, "invalid-ciphertext", `${path}.ciphertext`, "Ciphertext must be canonical base64url.");
  }
  if (!isCanonicalBase64Url(value.authTag, AUTH_TAG_BYTES, AUTH_TAG_BYTES)) {
    addFieldIssue(issues, "invalid-auth-tag", `${path}.authTag`, "Auth tag must be canonical base64url of 16 bytes.");
  }

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  const kdfValue = value.kdf as Record<string, unknown>;
  return {
    ok: true,
    value: {
      wrapVersion: 1,
      algorithmId: PASSWORD_WRAP_ALGORITHM,
      keyVersion: value.keyVersion as number,
      kdf: {
        name: "PBKDF2",
        hash: "SHA-256",
        iterations: kdfValue.iterations as number,
        salt: kdfValue.salt as string,
      },
      nonce: value.nonce as string,
      ciphertext: value.ciphertext as string,
      authTag: value.authTag as string,
    },
  };
}

export function validateRecoveryWrap(value: unknown): DomainResult<RecoveryWrap> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-wrap", "Recovery wrap must be an object.", "recoveryWrap")],
    };
  }
  const issues: DomainIssue[] = [];
  const path = "recoveryWrap";
  checkExactKeys(
    value,
    ["wrapVersion", "algorithmId", "keyVersion", "nonce", "ciphertext", "authTag"],
    path,
    issues,
  );
  if (value.wrapVersion !== WRAP_VERSION) {
    addFieldIssue(issues, "invalid-wrap-version", `${path}.wrapVersion`, "Unsupported recovery wrap version.");
  }
  if (value.algorithmId !== RECOVERY_WRAP_ALGORITHM) {
    addFieldIssue(issues, "invalid-wrap-algorithm", `${path}.algorithmId`, "Unsupported recovery wrap algorithm.");
  }
  if (!isPositiveInt32(value.keyVersion)) {
    addFieldIssue(issues, "invalid-key-version", `${path}.keyVersion`, "Key version must be a positive int32.");
  }
  if (!isCanonicalBase64Url(value.nonce, NONCE_BYTES, NONCE_BYTES)) {
    addFieldIssue(issues, "invalid-nonce", `${path}.nonce`, "Nonce must be canonical base64url of 12 bytes.");
  }
  if (!isCanonicalBase64Url(value.ciphertext, 1, MAX_CIPHERTEXT_BYTES)) {
    addFieldIssue(issues, "invalid-ciphertext", `${path}.ciphertext`, "Ciphertext must be canonical base64url.");
  }
  if (!isCanonicalBase64Url(value.authTag, AUTH_TAG_BYTES, AUTH_TAG_BYTES)) {
    addFieldIssue(issues, "invalid-auth-tag", `${path}.authTag`, "Auth tag must be canonical base64url of 16 bytes.");
  }

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return {
    ok: true,
    value: {
      wrapVersion: 1,
      algorithmId: RECOVERY_WRAP_ALGORITHM,
      keyVersion: value.keyVersion as number,
      nonce: value.nonce as string,
      ciphertext: value.ciphertext as string,
      authTag: value.authTag as string,
    },
  };
}

export function validateDataKeyWrap(value: unknown): DomainResult<DataKeyWrap> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-wrap", "Data-key wrap must be an object.", "wrap")],
    };
  }
  const issues: DomainIssue[] = [];
  const path = "wrap";
  checkExactKeys(
    value,
    ["wrapVersion", "algorithmId", "ephemeralPublicKey", "salt", "nonce", "ciphertext", "authTag"],
    path,
    issues,
  );
  if (value.wrapVersion !== WRAP_VERSION) {
    addFieldIssue(issues, "invalid-wrap-version", `${path}.wrapVersion`, "Unsupported data-key wrap version.");
  }
  if (value.algorithmId !== DATA_KEY_WRAP_ALGORITHM) {
    addFieldIssue(issues, "invalid-wrap-algorithm", `${path}.algorithmId`, "Unsupported data-key wrap algorithm.");
  }
  if (!isCanonicalBase64Url(value.ephemeralPublicKey, PUBLIC_KEY_BYTES, PUBLIC_KEY_BYTES)) {
    addFieldIssue(
      issues,
      "invalid-public-key",
      `${path}.ephemeralPublicKey`,
      "Ephemeral public key must be canonical base64url of 65 bytes.",
    );
  }
  if (!isCanonicalBase64Url(value.salt, SALT_MIN_BYTES, MAX_SALT_BYTES)) {
    addFieldIssue(issues, "invalid-salt", `${path}.salt`, "Salt must be canonical base64url of at least 16 bytes.");
  }
  if (!isCanonicalBase64Url(value.nonce, NONCE_BYTES, NONCE_BYTES)) {
    addFieldIssue(issues, "invalid-nonce", `${path}.nonce`, "Nonce must be canonical base64url of 12 bytes.");
  }
  if (!isCanonicalBase64Url(value.ciphertext, 1, MAX_CIPHERTEXT_BYTES)) {
    addFieldIssue(issues, "invalid-ciphertext", `${path}.ciphertext`, "Ciphertext must be canonical base64url.");
  }
  if (!isCanonicalBase64Url(value.authTag, AUTH_TAG_BYTES, AUTH_TAG_BYTES)) {
    addFieldIssue(issues, "invalid-auth-tag", `${path}.authTag`, "Auth tag must be canonical base64url of 16 bytes.");
  }

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return {
    ok: true,
    value: {
      wrapVersion: 1,
      algorithmId: DATA_KEY_WRAP_ALGORITHM,
      ephemeralPublicKey: value.ephemeralPublicKey as string,
      salt: value.salt as string,
      nonce: value.nonce as string,
      ciphertext: value.ciphertext as string,
      authTag: value.authTag as string,
    },
  };
}

export function validateDataKeyBundle(value: unknown): DomainResult<DataKeyBundle> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-key-bundle", "Data-key bundle must be an object.", "key")],
    };
  }
  const issues: DomainIssue[] = [];
  const path = "key";
  checkExactKeys(value, ["dataKeyId", "keyVersion", "wrap"], path, issues);
  if (!isValidId(value.dataKeyId)) {
    addFieldIssue(issues, "invalid-data-key-id", `${path}.dataKeyId`, "Data key id must be 1-128 characters.");
  }
  if (!isPositiveInt32(value.keyVersion)) {
    addFieldIssue(issues, "invalid-key-version", `${path}.keyVersion`, "Key version must be a positive int32.");
  }
  const wrapResult = validateDataKeyWrap(value.wrap);
  if (wrapResult.ok === false) {
    issues.push(...wrapResult.issues);
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return {
    ok: true,
    value: {
      dataKeyId: value.dataKeyId as string,
      keyVersion: value.keyVersion as number,
      wrap: (wrapResult as { ok: true; value: DataKeyWrap }).value,
    },
  };
}

export function validateIdentityPublicKey(value: unknown): DomainResult<string> {
  if (!isCanonicalBase64Url(value, PUBLIC_KEY_BYTES, PUBLIC_KEY_BYTES)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "invalid-public-key",
          "Identity public key must be canonical base64url of 65 bytes.",
          "identityPublicKey",
        ),
      ],
    };
  }
  return { ok: true, value };
}

export function validateRecoveryKeyString(value: unknown): DomainResult<string> {
  if (!isCanonicalBase64Url(value, RECOVERY_KEY_BYTES, RECOVERY_KEY_BYTES)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "invalid-recovery-key",
          "Recovery key must be canonical base64url of 32 bytes.",
          "recoveryKey",
        ),
      ],
    };
  }
  return { ok: true, value };
}
