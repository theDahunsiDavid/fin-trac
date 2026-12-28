// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  concatBytes,
  constantTimeEqual,
  decodeBase64Url,
  encodeBase64Url,
  randomBytes,
  zeroizeBytes,
} from "./base64url";

describe("base64url", () => {
  it("round-trips arbitrary byte lengths with canonical unpadded encoding", () => {
    for (let length = 0; length <= 40; length += 1) {
      const bytes = new Uint8Array(length);
      for (let index = 0; index < length; index += 1) bytes[index] = (index * 37 + length) & 0xff;
      const encoded = encodeBase64Url(bytes);
      expect(encoded).not.toContain("=");
      expect(encoded).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(decodeBase64Url(encoded)).toEqual(bytes);
    }
  });

  it("matches known base64url vectors", () => {
    expect(encodeBase64Url(new TextEncoder().encode("hello"))).toBe("aGVsbG8");
    expect(new TextDecoder().decode(decodeBase64Url("aGVsbG8"))).toBe("hello");
    expect(encodeBase64Url(new Uint8Array([0, 1, 2]))).toBe("AAEC");
  });

  it("rejects padded, non-alphabet, bad-length, and non-canonical input", () => {
    expect(() => decodeBase64Url("AAAA=")).toThrow();
    expect(() => decodeBase64Url("AA+A")).toThrow();
    expect(() => decodeBase64Url("AA/A")).toThrow();
    expect(() => decodeBase64Url("A")).toThrow();
    expect(() => decodeBase64Url("AAB")).toThrow();
    expect(() => decodeBase64Url("A".repeat(21) + "B")).toThrow();
  });

  it("generates random bytes and zeroizes buffers", () => {
    const a = randomBytes(32);
    const b = randomBytes(32);
    expect(a).toHaveLength(32);
    expect(constantTimeEqual(a, b)).toBe(false);
    expect(constantTimeEqual(a, new Uint8Array(a))).toBe(true);
    zeroizeBytes(a);
    expect(Array.from(a).every((value) => value === 0)).toBe(true);
    expect(() => randomBytes(-1)).toThrow();
    expect(concatBytes(new Uint8Array([1]), new Uint8Array([2, 3]))).toEqual(new Uint8Array([1, 2, 3]));
  });
});
