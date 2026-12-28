import { AUTH_TAG_BYTES, NONCE_BYTES, isCanonicalBase64Url } from "../../domain/keyMaterial";
import { decodeBase64Url, encodeBase64Url, randomBytes } from "./base64url";
import { CryptoOperationError } from "./errors";

export interface AesGcmFields {
  nonce: string;
  ciphertext: string;
  authTag: string;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new CryptoOperationError("webcrypto-unavailable");
  return subtle;
}

export async function encryptAesGcm(
  key: CryptoKey,
  plaintext: Uint8Array,
  aad: Uint8Array,
  nonce?: Uint8Array,
): Promise<AesGcmFields> {
  if (plaintext.length === 0) throw new CryptoOperationError("empty-plaintext");
  const iv = nonce === undefined ? randomBytes(NONCE_BYTES) : new Uint8Array(nonce);
  if (iv.length !== NONCE_BYTES) throw new CryptoOperationError("invalid-nonce");
  const combined = new Uint8Array(
    await getSubtle().encrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      key,
      plaintext,
    ),
  );
  if (combined.length < AUTH_TAG_BYTES) throw new CryptoOperationError("encrypt-failed");
  const ciphertext = combined.slice(0, combined.length - AUTH_TAG_BYTES);
  const authTag = combined.slice(combined.length - AUTH_TAG_BYTES);
  return {
    nonce: encodeBase64Url(iv),
    ciphertext: encodeBase64Url(ciphertext),
    authTag: encodeBase64Url(authTag),
  };
}

export async function decryptAesGcm(
  key: CryptoKey,
  fields: AesGcmFields,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (!isCanonicalBase64Url(fields.nonce, NONCE_BYTES, NONCE_BYTES)) {
    throw new CryptoOperationError("invalid-ciphertext-format");
  }
  if (!isCanonicalBase64Url(fields.authTag, AUTH_TAG_BYTES, AUTH_TAG_BYTES)) {
    throw new CryptoOperationError("invalid-ciphertext-format");
  }
  if (!isCanonicalBase64Url(fields.ciphertext, 1, 1024 * 1024)) {
    throw new CryptoOperationError("invalid-ciphertext-format");
  }
  const iv = decodeBase64Url(fields.nonce);
  const ciphertext = decodeBase64Url(fields.ciphertext);
  const authTag = decodeBase64Url(fields.authTag);
  const combined = new Uint8Array(ciphertext.length + authTag.length);
  combined.set(ciphertext, 0);
  combined.set(authTag, ciphertext.length);
  try {
    return new Uint8Array(
      await getSubtle().decrypt(
        { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
        key,
        combined,
      ),
    );
  } catch {
    throw new CryptoOperationError("decrypt-failed");
  }
}

export async function importAesGcmKey(
  raw: Uint8Array,
  usages: KeyUsage[],
  extractable = false,
): Promise<CryptoKey> {
  if (raw.length !== 32) throw new CryptoOperationError("invalid-key-length");
  return getSubtle().importKey("raw", raw, { name: "AES-GCM" }, extractable, usages);
}

export async function generateAesGcmKey(): Promise<CryptoKey> {
  return getSubtle().generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}
