import { describe, expect, it } from "vitest";
import {
  createEncryptedRecordEnvelope,
  parseEnvelope,
  serializeEnvelope,
  validateEnvelope,
  type EncryptedRecordEnvelope,
} from "./envelope";

function workspaceEnvelope(): Record<string, unknown> {
  return {
    envelopeVersion: 1,
    schemaVersion: 1,
    recordKind: "ledger-entry",
    recordId: "rec-1",
    workspaceId: "ws-1",
    keyScope: "workspace",
    crypto: {
      algorithmId: "xchacha20poly1305-v1",
      keyVersion: 1,
      nonce: "bm9uY2U=",
      ciphertext: "Y2lwaGVydGV4dA==",
      authTag: "dGFn",
    },
    sync: {
      mutationId: "mut-1",
      localRevision: 5,
    },
  };
}

function accountEnvelope(): Record<string, unknown> {
  return {
    ...workspaceEnvelope(),
    workspaceId: undefined,
    accountId: "acct-1",
    keyScope: "account",
    recordKind: "financial-account",
  };
}

function validWorkspaceEnvelope(): EncryptedRecordEnvelope {
  const result = validateEnvelope(workspaceEnvelope());
  if (!result.ok) throw new Error("test envelope setup failed");
  return result.value;
}

describe("encrypted record envelope contracts", () => {
  it("round-trips workspace and account scoped envelopes through JSON", () => {
    const workspace = validateEnvelope(workspaceEnvelope());
    expect(workspace.ok).toBe(true);
    if (workspace.ok) {
      expect(workspace.value).toEqual(workspaceEnvelope());
      const serialized = serializeEnvelope(workspace.value);
      expect(serialized.ok).toBe(true);
      if (serialized.ok) {
        const parsed = parseEnvelope(serialized.value);
        expect(parsed).toEqual(workspace);
        expect(serialized.value).not.toContain("BigInt");
      }
    }

    const accountInput = accountEnvelope();
    const account = createEncryptedRecordEnvelope(accountInput);
    expect(account.ok).toBe(true);
    if (account.ok) {
      expect(account.value).toMatchObject({
        keyScope: "account",
        accountId: "acct-1",
        recordKind: "financial-account",
      });
      expect(account.value.workspaceId).toBeUndefined();
      const serialized = serializeEnvelope(account.value);
      expect(serialized.ok).toBe(true);
      if (serialized.ok) expect(parseEnvelope(serialized.value)).toEqual(account);
    }
  });

  it("rejects dual workspace/account routes", () => {
    const withBoth = {
      ...workspaceEnvelope(),
      accountId: "acct-1",
    };
    const workspaceResult = validateEnvelope(withBoth);
    expect(workspaceResult.ok).toBe(false);
    if (!workspaceResult.ok) {
      expect(workspaceResult.issues.some((issue) => issue.code === "scope-routing-mismatch")).toBe(true);
    }
    const accountWithWorkspace = {
      ...accountEnvelope(),
      workspaceId: "ws-1",
    };
    const accountResult = validateEnvelope(accountWithWorkspace);
    expect(accountResult.ok).toBe(false);
    if (!accountResult.ok) {
      expect(accountResult.issues.some((issue) => issue.code === "scope-routing-mismatch")).toBe(true);
    }
  });

  it("rejects unknown fields and plaintext finance fields at every metadata level", () => {
    const topFinance = validateEnvelope({ ...workspaceEnvelope(), amount: "1000" });
    expect(topFinance.ok).toBe(false);
    if (!topFinance.ok) {
      expect(topFinance.issues.some((issue) => issue.code === "forbidden-plaintext-field")).toBe(
        true,
      );
    }

    const unknownTop = validateEnvelope({ ...workspaceEnvelope(), extra: "x" });
    expect(unknownTop.ok).toBe(false);
    if (!unknownTop.ok) {
      expect(unknownTop.issues.some((issue) => issue.code === "unknown-field")).toBe(true);
    }

    const base = workspaceEnvelope();
    const cryptoDescription = validateEnvelope({
      ...base,
      crypto: { ...(base.crypto as Record<string, unknown>), description: "groceries" },
    });
    expect(cryptoDescription.ok).toBe(false);
    if (!cryptoDescription.ok) {
      expect(
        cryptoDescription.issues.some((issue) => issue.code === "forbidden-plaintext-field"),
      ).toBe(true);
    }

    const syncCurrency = validateEnvelope({
      ...base,
      sync: { ...(base.sync as Record<string, unknown>), currency: "NGN", extra: 1 },
    });
    expect(syncCurrency.ok).toBe(false);
    if (!syncCurrency.ok) {
      expect(
        syncCurrency.issues.some((issue) => issue.code === "forbidden-plaintext-field"),
      ).toBe(true);
      expect(syncCurrency.issues.some((issue) => issue.code === "unknown-field")).toBe(true);
    }

    const ackRaw = validateEnvelope({
      ...base,
      ack: {
        mutationId: "mut-1",
        recordId: "rec-1",
        serverRevision: 1,
        serverCursor: "c1",
        rawRecord: {},
      },
    });
    expect(ackRaw.ok).toBe(false);
    if (!ackRaw.ok) {
      expect(ackRaw.issues.some((issue) => issue.code === "forbidden-plaintext-field")).toBe(
        true,
      );
    }
  });

  it("enforces key scope routing consistency", () => {
    const noWorkspace = { ...workspaceEnvelope(), workspaceId: undefined };
    const missingWorkspace = validateEnvelope(noWorkspace);
    expect(missingWorkspace.ok).toBe(false);
    if (!missingWorkspace.ok) {
      expect(
        missingWorkspace.issues.some((issue) => issue.code === "scope-routing-mismatch"),
      ).toBe(true);
    }

    const noAccount = { ...accountEnvelope(), accountId: undefined };
    const missingAccount = validateEnvelope(noAccount);
    expect(missingAccount.ok).toBe(false);
    if (!missingAccount.ok) {
      expect(
        missingAccount.issues.some((issue) => issue.code === "scope-routing-mismatch"),
      ).toBe(true);
    }

    expect(validateEnvelope({ ...workspaceEnvelope(), keyScope: "user" }).ok).toBe(false);
    expect(
      validateEnvelope({ ...workspaceEnvelope(), workspaceId: "  " }).ok,
    ).toBe(false);
  });

  it("validates versions, record kinds, and opaque crypto fields", () => {
    const base = workspaceEnvelope();
    expect(validateEnvelope({ ...base, envelopeVersion: 2 }).ok).toBe(false);
    expect(validateEnvelope({ ...base, schemaVersion: 0 }).ok).toBe(false);
    expect(validateEnvelope({ ...base, schemaVersion: 1.5 }).ok).toBe(false);
    expect(validateEnvelope({ ...base, schemaVersion: 2 }).ok).toBe(false);
    expect(validateEnvelope({ ...base, schemaVersion: 2147483648 }).ok).toBe(false);
    expect(validateEnvelope({ ...base, recordKind: "unknown-kind" }).ok).toBe(false);
    expect(validateEnvelope({ ...base, recordId: "" }).ok).toBe(false);
    expect(validateEnvelope({ ...base, recordId: "   " }).ok).toBe(false);
    expect(validateEnvelope({ ...base, recordId: "r".repeat(128) }).ok).toBe(true);
    expect(validateEnvelope({ ...base, recordId: "r".repeat(129) }).ok).toBe(false);
    expect(validateEnvelope({ ...base, workspaceId: "w".repeat(128) }).ok).toBe(true);
    expect(validateEnvelope({ ...base, workspaceId: "w".repeat(129) }).ok).toBe(false);

    const crypto = base.crypto as Record<string, unknown>;
    for (const field of ["algorithmId", "keyVersion", "nonce", "ciphertext", "authTag"] as const) {
      const missing = { ...crypto };
      delete missing[field];
      expect(
        validateEnvelope({ ...base, crypto: missing }).ok,
      ).toBe(false);
    }
    expect(
      validateEnvelope({ ...base, crypto: { ...crypto, keyVersion: 0 } }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({ ...base, crypto: { ...crypto, keyVersion: 2147483648 } }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({ ...base, crypto: { ...crypto, ciphertext: "   " } }).ok,
    ).toBe(false);
  });

  it("keeps client local revisions independent from server ack metadata", () => {
    const base = workspaceEnvelope();
    const withAck = validateEnvelope({
      ...base,
      sync: { mutationId: "mut-1", localRevision: 5 },
      ack: {
        mutationId: "mut-1",
        recordId: "rec-1",
        serverRevision: 99,
        serverCursor: "cursor-abc",
      },
    });
    expect(withAck.ok).toBe(true);
    if (withAck.ok) {
      expect(withAck.value.sync.localRevision).toBe(5);
      expect(withAck.value.ack?.serverRevision).toBe(99);
    }

    const lowerServerRevision = validateEnvelope({
      ...base,
      sync: { mutationId: "mut-1", localRevision: 5 },
      ack: {
        mutationId: "mut-1",
        recordId: "rec-1",
        serverRevision: 1,
        serverCursor: "cursor-abc",
      },
    });
    expect(lowerServerRevision.ok).toBe(true);

    expect(
      validateEnvelope({ ...base, sync: { mutationId: "mut-1", localRevision: 0 } }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({ ...base, sync: { mutationId: "mut-1", localRevision: 2147483648 } }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({ ...base, sync: { mutationId: "   ", localRevision: 1 } }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({ ...base, sync: { mutationId: "m".repeat(129), localRevision: 1 } }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({
        ...base,
        sync: { mutationId: "mut-1", localRevision: 2 },
        ack: {
          mutationId: "mut-other",
          recordId: "rec-1",
          serverRevision: 99,
          serverCursor: "cursor-abc",
        },
      }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({
        ...base,
        ack: {
          mutationId: "mut-1",
          recordId: "rec-other",
          serverRevision: 99,
          serverCursor: "cursor-abc",
        },
      }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({
        ...base,
        ack: {
          mutationId: "mut-1",
          recordId: "rec-1",
          serverRevision: 0,
          serverCursor: "cursor-abc",
        },
      }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({
        ...base,
        ack: {
          mutationId: "mut-1",
          recordId: "rec-1",
          serverRevision: 99,
          serverCursor: "",
        },
      }).ok,
    ).toBe(false);
    expect(
      validateEnvelope({
        ...base,
        ack: {
          mutationId: "mut-1",
          recordId: "rec-1",
          serverRevision: 2147483648,
          serverCursor: "cursor-abc",
        },
      }).ok,
    ).toBe(false);
  });

  it("rejects malformed JSON and non-JSON-safe values without throwing", () => {
    expect(parseEnvelope("{").ok).toBe(false);
    expect(parseEnvelope("").ok).toBe(false);
    expect(parseEnvelope("null").ok).toBe(false);

    const base = workspaceEnvelope();
    const bigintRevision = {
      ...base,
      sync: { mutationId: "mut-1", localRevision: 5n },
    };
    expect(validateEnvelope(bigintRevision).ok).toBe(false);
    const fixed = validWorkspaceEnvelope();
    const serialized = serializeEnvelope(fixed);
    expect(serialized.ok).toBe(true);
    if (serialized.ok) {
      expect(() => JSON.stringify(serialized.value)).not.toThrow();
      expect(JSON.parse(serialized.value)).toEqual(fixed);
    }
  });
});
