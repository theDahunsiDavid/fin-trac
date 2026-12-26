// @vitest-environment node
import { describe, expect, it } from "vitest";
import { validateEnvelope, type EncryptedRecordEnvelope } from "../../src/domain/envelope";
import { generateAesGcmKey } from "../../src/services/crypto/aesGcm";
import {
  canonicalRecordAadString,
  decryptRecordPayload,
  encryptRecordPayload,
  type RecordEncryptMetadata,
} from "../../src/services/crypto/recordCrypto";
import { validateRecordCreateBody } from "./contracts";

function workspaceMetadata(): RecordEncryptMetadata {
  return {
    envelopeVersion: 1,
    schemaVersion: 1,
    recordKind: "workspace",
    recordId: "rec-w1",
    keyScope: "workspace",
    workspaceId: "ws-a",
    keyVersion: 1,
  };
}

function accountMetadata(): RecordEncryptMetadata {
  return {
    envelopeVersion: 1,
    schemaVersion: 1,
    recordKind: "ledger-entry",
    recordId: "rec-a1",
    keyScope: "account",
    accountId: "acct-a",
    keyVersion: 1,
  };
}

function envelopeFor(
  metadata: RecordEncryptMetadata,
  crypto: EncryptedRecordEnvelope["crypto"],
): Record<string, unknown> {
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
  };
}

function expectApiRejects(value: unknown): void {
  expect(() => validateRecordCreateBody(value)).toThrow(
    expect.objectContaining({ status: 400, code: "invalid-input" }),
  );
}

describe("cross-layer record contract alignment", () => {
  it("accepts the same valid workspace and account records in encryption, envelope, AAD, and API layers", async () => {
    const dataKey = await generateAesGcmKey();
    const plaintext = new TextEncoder().encode("synthetic cross-layer");

    for (const metadata of [workspaceMetadata(), accountMetadata()]) {
      const crypto = await encryptRecordPayload(dataKey, metadata, plaintext);
      const envelope = envelopeFor(metadata, crypto);
      expect(validateEnvelope(envelope).ok).toBe(true);
      const validated = validateRecordCreateBody(envelope);
      expect(validated.envelope.recordId).toBe(metadata.recordId);
      expect(validated.scopeId).toBe(metadata.workspaceId ?? metadata.accountId);
      expect(new TextDecoder().decode(await decryptRecordPayload(dataKey, envelope))).toBe("synthetic cross-layer");
      expect(canonicalRecordAadString({
        ...metadata,
        algorithmId: "AES-256-GCM",
      })).toContain('"type":"fintrac-record-aad"');
    }
  });

  it("rejects schemaVersion other than 1 consistently across all layers", async () => {
    const dataKey = await generateAesGcmKey();
    const crypto = await encryptRecordPayload(dataKey, workspaceMetadata(), new TextEncoder().encode("x"));
    const badEnvelope = { ...envelopeFor(workspaceMetadata(), crypto), schemaVersion: 2 };
    expect(validateEnvelope(badEnvelope).ok).toBe(false);
    expectApiRejects(badEnvelope);
    expect(() => canonicalRecordAadString({
      ...workspaceMetadata(),
      schemaVersion: 2,
      algorithmId: "AES-256-GCM",
    })).toThrow();
    await expect(encryptRecordPayload(
      dataKey,
      { ...workspaceMetadata(), schemaVersion: 2 },
      new TextEncoder().encode("x"),
    )).rejects.toThrow();
    await expect(decryptRecordPayload(dataKey, badEnvelope)).rejects.toThrow();
  });

  it("rejects dual routes consistently across envelope, API, AAD, and decrypt", async () => {
    const dataKey = await generateAesGcmKey();
    const crypto = await encryptRecordPayload(dataKey, workspaceMetadata(), new TextEncoder().encode("x"));
    const dualWorkspace = {
      ...envelopeFor(workspaceMetadata(), crypto),
      accountId: "acct-a",
    };
    expect(validateEnvelope(dualWorkspace).ok).toBe(false);
    expectApiRejects(dualWorkspace);
    expect(() => canonicalRecordAadString({
      ...workspaceMetadata(),
      accountId: "acct-a",
      algorithmId: "AES-256-GCM",
    })).toThrow();
    await expect(decryptRecordPayload(dataKey, dualWorkspace)).rejects.toThrow();

    const accountCrypto = await encryptRecordPayload(dataKey, accountMetadata(), new TextEncoder().encode("x"));
    const dualAccount = {
      ...envelopeFor(accountMetadata(), accountCrypto),
      workspaceId: "ws-a",
    };
    expect(validateEnvelope(dualAccount).ok).toBe(false);
    expectApiRejects(dualAccount);
    expect(() => canonicalRecordAadString({
      ...accountMetadata(),
      workspaceId: "ws-a",
      algorithmId: "AES-256-GCM",
    })).toThrow();
    await expect(decryptRecordPayload(dataKey, dualAccount)).rejects.toThrow();
  });

  it("rejects unbounded/blank IDs and out-of-range integers consistently across layers", async () => {
    const dataKey = await generateAesGcmKey();
    const validCrypto = await encryptRecordPayload(
      dataKey,
      workspaceMetadata(),
      new TextEncoder().encode("x"),
    );
    const invalidEnvelopes: Record<string, unknown>[] = [
      { ...envelopeFor(workspaceMetadata(), validCrypto), recordId: "   " },
      { ...envelopeFor(workspaceMetadata(), validCrypto), recordId: "r".repeat(129) },
      { ...envelopeFor(workspaceMetadata(), validCrypto), workspaceId: "w".repeat(129) },
      { ...envelopeFor(workspaceMetadata(), validCrypto), sync: { mutationId: "   ", localRevision: 1 } },
      { ...envelopeFor(workspaceMetadata(), validCrypto), sync: { mutationId: "mut-1", localRevision: 2147483648 } },
      { ...envelopeFor(workspaceMetadata(), validCrypto), crypto: { ...validCrypto, keyVersion: 2147483648 } },
    ];
    for (const badEnvelope of invalidEnvelopes) {
      expect(validateEnvelope(badEnvelope).ok).toBe(false);
      expectApiRejects(badEnvelope);
    }

    for (const badMetadata of [
      { ...workspaceMetadata(), recordId: "   " },
      { ...workspaceMetadata(), recordId: "r".repeat(129) },
      { ...workspaceMetadata(), workspaceId: "w".repeat(129) },
      { ...workspaceMetadata(), keyVersion: 2147483648 },
    ]) {
      expect(() => canonicalRecordAadString({ ...badMetadata, algorithmId: "AES-256-GCM" })).toThrow();
      await expect(encryptRecordPayload(dataKey, badMetadata, new TextEncoder().encode("x"))).rejects.toThrow();
    }
  });
});
