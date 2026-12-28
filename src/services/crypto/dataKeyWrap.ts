import {
  PUBLIC_KEY_BYTES,
  isPositiveInt32,
  isValidId,
  validateDataKeyWrap,
  type DataKeyWrap,
} from "../../domain/keyMaterial";
import { decryptAesGcm, encryptAesGcm, importAesGcmKey } from "./aesGcm";
import { decodeBase64Url, encodeBase64Url, randomBytes, zeroizeBytes } from "./base64url";
import { CryptoOperationError } from "./errors";
import {
  decodeIdentityPublicKey,
  importIdentityPublicKeyRaw,
} from "./identityKey";

const DATA_KEY_WRAP_ALGORITHM = "ECDH-P256+HKDF-SHA256+AES-256-GCM";
const NONCE_BYTES = 12;
const SALT_BYTES = 16;
const DATA_KEY_BYTES = 32;

export interface DataKeyWrapBinding {
  recipientUserId: string;
  dataKeyId: string;
  keyVersion: number;
  scope: "workspace" | "account";
  routeId: string;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new CryptoOperationError("webcrypto-unavailable");
  return subtle;
}

function requireBinding(binding: DataKeyWrapBinding): void {
  if (!isValidId(binding.recipientUserId)) throw new CryptoOperationError("invalid-binding");
  if (!isValidId(binding.dataKeyId)) throw new CryptoOperationError("invalid-binding");
  if (!isPositiveInt32(binding.keyVersion)) throw new CryptoOperationError("invalid-binding");
  if (binding.scope !== "workspace" && binding.scope !== "account") {
    throw new CryptoOperationError("invalid-binding");
  }
  if (!isValidId(binding.routeId)) throw new CryptoOperationError("invalid-binding");
}

function descriptorBytes(
  kind: "fintrac-data-key-wrap-info" | "fintrac-data-key-wrap-aad",
  binding: DataKeyWrapBinding,
): Uint8Array {
  requireBinding(binding);
  const route =
    binding.scope === "workspace"
      ? { workspaceId: binding.routeId }
      : { accountId: binding.routeId };
  return new TextEncoder().encode(
    JSON.stringify({
      type: kind,
      descriptorVersion: 1,
      wrapVersion: 1,
      purpose: "data-key",
      recipientUserId: binding.recipientUserId,
      dataKeyId: binding.dataKeyId,
      keyVersion: binding.keyVersion,
      scope: binding.scope,
      route,
    }),
  );
}

export function generateDataKeyRaw(): Uint8Array {
  return randomBytes(DATA_KEY_BYTES);
}

export async function importDataKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== DATA_KEY_BYTES) throw new CryptoOperationError("invalid-data-key");
  return importAesGcmKey(raw, ["encrypt", "decrypt"], false);
}

export interface WrapDataKeyOptions extends DataKeyWrapBinding {
  ownerPublicKey: string;
  salt?: Uint8Array;
  nonce?: Uint8Array;
}

export async function wrapDataKeyForOwner(
  rawDataKey: Uint8Array,
  options: WrapDataKeyOptions,
): Promise<DataKeyWrap> {
  requireBinding(options);
  if (rawDataKey.length !== DATA_KEY_BYTES) throw new CryptoOperationError("invalid-data-key");
  const subtle = getSubtle();
  const ownerPublicKey = await importIdentityPublicKeyRaw(decodeIdentityPublicKey(options.ownerPublicKey));
  const ephemeral = (await subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const ephemeralPublicRaw = new Uint8Array(
    await subtle.exportKey("raw", ephemeral.publicKey),
  );
  if (ephemeralPublicRaw.length !== PUBLIC_KEY_BYTES) {
    throw new CryptoOperationError("wrap-failed");
  }
  const salt = options.salt === undefined ? randomBytes(SALT_BYTES) : new Uint8Array(options.salt);
  if (salt.length < 16 || salt.length > 1024) throw new CryptoOperationError("invalid-salt");
  const nonce = options.nonce === undefined ? randomBytes(NONCE_BYTES) : new Uint8Array(options.nonce);
  if (nonce.length !== NONCE_BYTES) throw new CryptoOperationError("invalid-nonce");

  let sharedSecret: Uint8Array | null = null;
  try {
    sharedSecret = new Uint8Array(
      await subtle.deriveBits(
        { name: "ECDH", public: ownerPublicKey },
        ephemeral.privateKey,
        256,
      ),
    );
    const hkdfKey = await subtle.importKey("raw", sharedSecret, "HKDF", false, ["deriveKey"]);
    const info = descriptorBytes("fintrac-data-key-wrap-info", options);
    const kek = await subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    );
    const aad = descriptorBytes("fintrac-data-key-wrap-aad", options);
    const fields = await encryptAesGcm(kek, rawDataKey, aad, nonce);
    return {
      wrapVersion: 1,
      algorithmId: DATA_KEY_WRAP_ALGORITHM,
      ephemeralPublicKey: encodeBase64Url(ephemeralPublicRaw),
      salt: encodeBase64Url(salt),
      nonce: fields.nonce,
      ciphertext: fields.ciphertext,
      authTag: fields.authTag,
    };
  } catch (error) {
    if (error instanceof CryptoOperationError) throw error;
    throw new CryptoOperationError("wrap-failed");
  } finally {
    if (sharedSecret !== null) zeroizeBytes(sharedSecret);
  }
}

export async function createDataKeyForOwner(
  options: WrapDataKeyOptions,
): Promise<{ key: CryptoKey; wrap: DataKeyWrap }> {
  const rawDataKey = generateDataKeyRaw();
  try {
    const wrap = await wrapDataKeyForOwner(rawDataKey, options);
    const key = await importDataKey(rawDataKey);
    return { key, wrap };
  } finally {
    zeroizeBytes(rawDataKey);
  }
}

export async function unwrapDataKeyForOwner(
  wrapValue: unknown,
  identityPrivateKey: CryptoKey,
  binding: DataKeyWrapBinding,
): Promise<CryptoKey> {
  requireBinding(binding);
  const validated = validateDataKeyWrap(wrapValue);
  if (!validated.ok) throw new CryptoOperationError("invalid-wrap");
  const wrap = validated.value;
  const subtle = getSubtle();

  let sharedSecret: Uint8Array | null = null;
  let rawDataKey: Uint8Array | null = null;
  try {
    const ephemeralPublicKey = await importIdentityPublicKeyRaw(
      decodeBase64Url(wrap.ephemeralPublicKey),
    );
    sharedSecret = new Uint8Array(
      await subtle.deriveBits(
        { name: "ECDH", public: ephemeralPublicKey },
        identityPrivateKey,
        256,
      ),
    );
    const hkdfKey = await subtle.importKey("raw", sharedSecret, "HKDF", false, ["deriveKey"]);
    const salt = decodeBase64Url(wrap.salt);
    const info = descriptorBytes("fintrac-data-key-wrap-info", binding);
    const kek = await subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const aad = descriptorBytes("fintrac-data-key-wrap-aad", binding);
    rawDataKey = await decryptAesGcm(kek, wrap, aad);
    if (rawDataKey.length !== DATA_KEY_BYTES) throw new CryptoOperationError("invalid-data-key");
    return await importDataKey(rawDataKey);
  } catch (error) {
    if (error instanceof CryptoOperationError) throw error;
    throw new CryptoOperationError("unwrap-failed");
  } finally {
    if (sharedSecret !== null) zeroizeBytes(sharedSecret);
    if (rawDataKey !== null) zeroizeBytes(rawDataKey);
  }
}

