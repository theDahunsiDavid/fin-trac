import { hasCanonicalBase64UrlPadBits } from "../../domain/keyMaterial";
import { CryptoOperationError } from "./errors";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export function encodeBase64Url(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index] as number;
    const hasB1 = index + 1 < bytes.length;
    const hasB2 = index + 2 < bytes.length;
    const b1 = hasB1 ? (bytes[index + 1] as number) : 0;
    const b2 = hasB2 ? (bytes[index + 2] as number) : 0;

    output += ALPHABET[b0 >> 2];
    output += ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (hasB1) {
      output += ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (hasB2) {
      output += ALPHABET[b2 & 0x3f];
    }
  }
  return output;
}

function decodeChar(char: string): number {
  const value = ALPHABET.indexOf(char);
  if (value < 0) throw new CryptoOperationError("invalid-base64url");
  return value;
}

export function decodeBase64Url(value: string): Uint8Array {
  if (typeof value !== "string") throw new CryptoOperationError("invalid-base64url");
  if (value.length === 0) return new Uint8Array(0);
  if (!BASE64URL_PATTERN.test(value)) throw new CryptoOperationError("invalid-base64url");
  const remainder = value.length % 4;
  if (remainder === 1) throw new CryptoOperationError("invalid-base64url");
  if (!hasCanonicalBase64UrlPadBits(value)) throw new CryptoOperationError("invalid-base64url");

  const output = new Uint8Array(Math.floor((value.length * 3) / 4));
  let outIndex = 0;
  let buffer = 0;
  let bits = 0;
  for (const char of value) {
    buffer = (buffer << 6) | decodeChar(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[outIndex] = (buffer >> bits) & 0xff;
      outIndex += 1;
    }
  }
  return output;
}

export function randomBytes(length: number): Uint8Array {
  if (!Number.isInteger(length) || length < 0) {
    throw new CryptoOperationError("invalid-random-length");
  }
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= (a[index] as number) ^ (b[index] as number);
  }
  return difference === 0;
}

/**
 * Best-effort zeroization of temporary byte arrays. JavaScript GC and engine
 * copying mean this cannot guarantee secrets are erased from memory; it only
 * clears our own temporary buffers after use.
 */
export function zeroizeBytes(bytes: Uint8Array): void {
  bytes.fill(0);
}
