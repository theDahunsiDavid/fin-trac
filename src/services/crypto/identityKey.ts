import { PUBLIC_KEY_BYTES, isCanonicalBase64Url } from "../../domain/keyMaterial";
import { decodeBase64Url, encodeBase64Url } from "./base64url";
import { CryptoOperationError } from "./errors";

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new CryptoOperationError("webcrypto-unavailable");
  return subtle;
}

const ECDH_PARAMS = { name: "ECDH", namedCurve: "P-256" } as const;

export async function generateIdentityKeyPair(): Promise<{
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}> {
  const pair = (await getSubtle().generateKey(ECDH_PARAMS, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
}

export async function exportIdentityPublicKeyRaw(publicKey: CryptoKey): Promise<Uint8Array> {
  const raw = new Uint8Array(await getSubtle().exportKey("raw", publicKey));
  if (raw.length !== PUBLIC_KEY_BYTES) throw new CryptoOperationError("invalid-public-key");
  return raw;
}

export async function exportIdentityPrivateKeyPkcs8(privateKey: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await getSubtle().exportKey("pkcs8", privateKey));
}

export function encodeIdentityPublicKey(raw: Uint8Array): string {
  if (raw.length !== PUBLIC_KEY_BYTES) throw new CryptoOperationError("invalid-public-key");
  return encodeBase64Url(raw);
}

export function decodeIdentityPublicKey(value: string): Uint8Array {
  if (!isCanonicalBase64Url(value, PUBLIC_KEY_BYTES, PUBLIC_KEY_BYTES)) {
    throw new CryptoOperationError("invalid-public-key");
  }
  return decodeBase64Url(value);
}

export async function importIdentityPrivateKeyPkcs8(pkcs8: Uint8Array): Promise<CryptoKey> {
  try {
    // Restored identity private keys must be nonextractable.
    return await getSubtle().importKey("pkcs8", pkcs8, ECDH_PARAMS, false, ["deriveBits"]);
  } catch {
    throw new CryptoOperationError("invalid-identity-private-key");
  }
}

export async function importIdentityPublicKeyRaw(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== PUBLIC_KEY_BYTES) throw new CryptoOperationError("invalid-public-key");
  try {
    return await getSubtle().importKey("raw", raw, ECDH_PARAMS, false, []);
  } catch {
    throw new CryptoOperationError("invalid-public-key");
  }
}

export async function importIdentityPublicKey(value: string): Promise<CryptoKey> {
  return importIdentityPublicKeyRaw(decodeIdentityPublicKey(value));
}
