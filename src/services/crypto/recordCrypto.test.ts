// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseEnvelope, serializeEnvelope, validateEnvelope, type EncryptedRecordEnvelope } from "../../domain/envelope";
import { generateAesGcmKey } from "./aesGcm";
import { decodeBase64Url, encodeBase64Url } from "./base64url";
import {
  canonicalRecordAadString,
  decryptRecordPayload,
  encryptRecordPayload,
  recordAadBytes,
  type RecordEncryptMetadata,
} from "./recordCrypto";

const accountMetadata: RecordEncryptMetadata = {
  envelopeVersion: 1,
  schemaVersion: 1,
  recordKind: "ledger-entry",
  recordId: "rec-a1",
  keyScope: "account",
  accountId: "acct-a",
  keyVersion: 1,
};

const workspaceMetadata: RecordEncryptMetadata = {
  envelopeVersion: 1,
  schemaVersion: 1,
  recordKind: "workspace",
  recordId: "rec-w1",
  keyScope: "workspace",
  workspaceId: "ws-a",
  keyVersion: 1,
};

function makeEnvelope(
  metadata: RecordEncryptMetadata,
  crypto: Awaited<ReturnType<typeof encryptRecordPayload>>,
  extra: Partial<EncryptedRecordEnvelope> = {},
): EncryptedRecordEnvelope {
  return {
    envelopeVersion: metadata.envelopeVersion,
    schemaVersion: metadata.schemaVersion,
    recordKind: metadata.recordKind,
    recordId: metadata.recordId,
    ...(metadata.workspaceId === undefined ? {} : { workspaceId: metadata.workspaceId }),
    ...(metadata.accountId === undefined ? {} : { accountId: metadata.accountId }),
    keyScope: metadata.keyScope,
    crypto,
    sync: { mutationId: "mut-1", localRevision: 1 },
    ...extra,
  };
}

describe("canonical record AAD", () => {
  it("is versioned, domain-separated, fixed-order, and route-specific", () => {
    const workspaceAad = canonicalRecordAadString({
      ...workspaceMetadata,
      algorithmId: "AES-256-GCM",
    });
    const accountAad = canonicalRecordAadString({
      ...accountMetadata,
      algorithmId: "AES-256-GCM",
    });
    expect(workspaceAad).toBe(
      JSON.stringify({
        type: "fintrac-record-aad",
        aadVersion: 1,
        envelopeVersion: 1,
        schemaVersion: 1,
        recordKind: "workspace",
        recordId: "rec-w1",
        keyScope: "workspace",
        route: { workspaceId: "ws-a" },
        algorithmId: "AES-256-GCM",
        keyVersion: 1,
      }),
    );
    expect(accountAad).toContain('"route":{"accountId":"acct-a"}');
    expect(accountAad).not.toContain("workspaceId");
    expect(workspaceAad).not.toContain("accountId");
    expect(new TextDecoder().decode(recordAadBytes({ ...accountMetadata, algorithmId: "AES-256-GCM" }))).toBe(accountAad);

    const variants = [
      { ...accountMetadata, recordId: "rec-a2", algorithmId: "AES-256-GCM" },
      { ...accountMetadata, recordKind: "financial-account" as const, algorithmId: "AES-256-GCM" },
      { ...accountMetadata, keyVersion: 2, algorithmId: "AES-256-GCM" },
      { ...accountMetadata, accountId: "acct-b", algorithmId: "AES-256-GCM" },
      { ...workspaceMetadata, workspaceId: "ws-b", algorithmId: "AES-256-GCM" },
      { ...accountMetadata, algorithmId: "AES-128-GCM" },
    ];
    for (const variant of variants) {
      expect(canonicalRecordAadString(variant)).not.toBe(accountAad);
    }
  });

  it("rejects route/scope inconsistencies", () => {
    expect(() => canonicalRecordAadString({
      ...accountMetadata,
      workspaceId: "ws-a",
      algorithmId: "AES-256-GCM",
    })).toThrow();
    expect(() => canonicalRecordAadString({
      ...workspaceMetadata,
      accountId: "acct-a",
      algorithmId: "AES-256-GCM",
    })).toThrow();
    expect(() => canonicalRecordAadString({
      ...accountMetadata,
      accountId: undefined,
      algorithmId: "AES-256-GCM",
    })).toThrow();
    expect(() => canonicalRecordAadString({
      ...accountMetadata,
      schemaVersion: 0,
      algorithmId: "AES-256-GCM",
    })).toThrow();
    expect(() => canonicalRecordAadString({
      ...accountMetadata,
      schemaVersion: 2,
      algorithmId: "AES-256-GCM",
    })).toThrow();
    expect(() => canonicalRecordAadString({
      ...accountMetadata,
      recordId: "r".repeat(129),
      algorithmId: "AES-256-GCM",
    })).toThrow();
  });
});

describe("record encryption payloads", () => {
  it("round-trips through exact canonical envelope JSON compatibility", async () => {
    const dataKey = await generateAesGcmKey();
    const plaintext = new TextEncoder().encode(JSON.stringify({ amountMinorUnits: 1250, description: "synthetic" }));
    const payload = await encryptRecordPayload(dataKey, accountMetadata, plaintext);
    expect(payload.algorithmId).toBe("AES-256-GCM");
    expect(payload.keyVersion).toBe(1);
    expect(payload.nonce).toHaveLength(16);
    expect(payload.authTag).toHaveLength(22);

    const envelope = makeEnvelope(accountMetadata, payload, {
      ack: { mutationId: "mut-1", recordId: "rec-a1", serverRevision: 1, serverCursor: "1" },
    });
    expect(validateEnvelope(envelope).ok).toBe(true);
    const serialized = serializeEnvelope(envelope);
    expect(serialized.ok).toBe(true);
    if (!serialized.ok) throw new Error("expected serialization");
    const parsed = parseEnvelope(serialized.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected parse");
    expect(parsed.value.accountId).toBe("acct-a");
    expect(parsed.value.workspaceId).toBeUndefined();
    const decrypted = await decryptRecordPayload(dataKey, parsed.value);
    expect(new TextDecoder().decode(decrypted)).toBe('{"amountMinorUnits":1250,"description":"synthetic"}');
  });

  it("rejects empty plaintext consistently with non-empty ciphertext validation", async () => {
    const dataKey = await generateAesGcmKey();
    await expect(encryptRecordPayload(dataKey, workspaceMetadata, new Uint8Array(0))).rejects.toThrow("empty-plaintext");
  });

  it("uses random nonces and ciphertexts per encryption", async () => {
    const dataKey = await generateAesGcmKey();
    const plaintext = new TextEncoder().encode("same");
    const first = await encryptRecordPayload(dataKey, workspaceMetadata, plaintext);
    const second = await encryptRecordPayload(dataKey, workspaceMetadata, plaintext);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(first.authTag).not.toBe(second.authTag);
  });

  it("fails closed on tamper, wrong key, wrong route/scope, and wrong AAD fields", async () => {
    const dataKey = await generateAesGcmKey();
    const otherKey = await generateAesGcmKey();
    const plaintext = new TextEncoder().encode("synthetic ledger entry");
    const payload = await encryptRecordPayload(dataKey, accountMetadata, plaintext);
    const envelope = makeEnvelope(accountMetadata, payload);

    await expect(decryptRecordPayload(otherKey, envelope)).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, { ...envelope, recordId: "rec-a2" })).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, { ...envelope, recordKind: "financial-account" })).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, { ...envelope, schemaVersion: 2 })).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, { ...envelope, accountId: "acct-b" })).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, {
      ...envelope,
      keyScope: "workspace",
      workspaceId: "acct-a",
      accountId: undefined,
    })).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, {
      ...envelope,
      crypto: { ...envelope.crypto, keyVersion: 2 },
    })).rejects.toThrow();

    const cipher = decodeBase64Url(payload.ciphertext);
    cipher[0] = (cipher[0] as number) ^ 0xff;
    await expect(decryptRecordPayload(dataKey, {
      ...envelope,
      crypto: { ...payload, ciphertext: encodeBase64Url(cipher) },
    })).rejects.toThrow();

    const tag = decodeBase64Url(payload.authTag);
    tag[0] = (tag[0] as number) ^ 0xff;
    await expect(decryptRecordPayload(dataKey, {
      ...envelope,
      crypto: { ...payload, authTag: encodeBase64Url(tag) },
    })).rejects.toThrow();

    const nonce = decodeBase64Url(payload.nonce);
    nonce[0] = (nonce[0] as number) ^ 0xff;
    await expect(decryptRecordPayload(dataKey, {
      ...envelope,
      crypto: { ...payload, nonce: encodeBase64Url(nonce) },
    })).rejects.toThrow();

    await expect(decryptRecordPayload(dataKey, {
      ...envelope,
      crypto: { ...payload, authTag: "A".repeat(21) + "B" },
    })).rejects.toThrow();
  });

  it("rejects invalid envelopes before decrypting", async () => {
    const dataKey = await generateAesGcmKey();
    await expect(decryptRecordPayload(dataKey, { envelopeVersion: 2 })).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, null)).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, makeEnvelope(accountMetadata, {
      algorithmId: "AES-128-GCM",
      keyVersion: 1,
      nonce: "A".repeat(16),
      ciphertext: "AAAA",
      authTag: "A".repeat(22),
    }))).rejects.toThrow();
  });
});
