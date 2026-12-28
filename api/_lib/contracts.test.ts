// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  validateDeviceDeleteQuery,
  validateDeviceRegisterBody,
  validateIdentityCreateBody,
  validateIdentityRewrapBody,
  validateListRecordsQuery,
  validateRecordCreateBody,
  validateWorkspaceCreateBody,
} from "./contracts";

const NONCE = "A".repeat(16);
const TAG = "A".repeat(22);
const SALT = "A".repeat(22);
const POINT = "A".repeat(87);
const CIPHERTEXT = "AAAA";

function passwordWrap(keyVersion = 1) {
  return {
    wrapVersion: 1,
    algorithmId: "AES-256-GCM",
    keyVersion,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 100_000, salt: SALT },
    nonce: NONCE,
    ciphertext: CIPHERTEXT,
    authTag: TAG,
  };
}

function recoveryWrap(keyVersion = 1) {
  return {
    wrapVersion: 1,
    algorithmId: "AES-256-GCM",
    keyVersion,
    nonce: NONCE,
    ciphertext: CIPHERTEXT,
    authTag: TAG,
  };
}

function dataKeyWrap() {
  return {
    wrapVersion: 1,
    algorithmId: "ECDH-P256+HKDF-SHA256+AES-256-GCM",
    ephemeralPublicKey: POINT,
    salt: SALT,
    nonce: NONCE,
    ciphertext: CIPHERTEXT,
    authTag: TAG,
  };
}

function keyBundle(dataKeyId: string, keyVersion = 1) {
  return { dataKeyId, keyVersion, wrap: dataKeyWrap() };
}

function workspaceEnvelope() {
  return {
    envelopeVersion: 1,
    schemaVersion: 1,
    recordKind: "workspace",
    recordId: "rec-w1",
    workspaceId: "ws-a",
    keyScope: "workspace",
    crypto: {
      algorithmId: "AES-256-GCM",
      keyVersion: 1,
      nonce: NONCE,
      ciphertext: CIPHERTEXT,
      authTag: TAG,
    },
    sync: { mutationId: "mut-1", localRevision: 1 },
  };
}

function accountEnvelope(recordKind = "ledger-entry") {
  return {
    envelopeVersion: 1,
    schemaVersion: 1,
    recordKind,
    recordId: "rec-a1",
    accountId: "acct-a",
    keyScope: "account",
    crypto: {
      algorithmId: "AES-256-GCM",
      keyVersion: 1,
      nonce: NONCE,
      ciphertext: CIPHERTEXT,
      authTag: TAG,
    },
    sync: { mutationId: "mut-a1", localRevision: 1 },
  };
}

function expectInvalid(run: () => unknown): void {
  expect(run).toThrow(expect.objectContaining({ status: 400, code: "invalid-input" }));
}

describe("record create contract", () => {
  it("accepts valid workspace and account envelopes", () => {
    const workspace = validateRecordCreateBody(workspaceEnvelope());
    expect(workspace.envelope.recordId).toBe("rec-w1");
    expect(workspace.scopeId).toBe("ws-a");
    expect(workspace.envelope.ack).toBeUndefined();

    const ledger = validateRecordCreateBody(accountEnvelope("ledger-entry"));
    expect(ledger.scopeId).toBe("acct-a");
    const account = validateRecordCreateBody(accountEnvelope("financial-account"));
    expect(account.envelope.accountId).toBe("acct-a");
  });

  it("rejects ack and unknown/plaintext fields", () => {
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      ack: { mutationId: "mut-1", recordId: "rec-w1", serverRevision: 1, serverCursor: "1" },
    }));
    for (const field of ["amount", "date", "description", "currency", "payee", "category", "status"]) {
      expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), [field]: "forbidden" }));
    }
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), extra: 1 }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      crypto: { ...workspaceEnvelope().crypto, extra: 1 },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      crypto: { ...workspaceEnvelope().crypto, amount: 10 },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      sync: { ...workspaceEnvelope().sync, extra: 1 },
    }));
  });

  it("enforces Item 4 kinds and strict route by keyScope", () => {
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), recordKind: "receipt-allocation" }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), recordKind: "ledger-entry" }));
    expectInvalid(() => validateRecordCreateBody({ ...accountEnvelope(), recordKind: "workspace" }));
    expectInvalid(() => validateRecordCreateBody({ ...accountEnvelope(), recordKind: "receipt-allocation" }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      accountId: "acct-a",
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...accountEnvelope(),
      workspaceId: "ws-a",
    }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), workspaceId: undefined }));
    expectInvalid(() => validateRecordCreateBody({ ...accountEnvelope(), accountId: undefined }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), keyScope: "account" }));
  });

  it("enforces envelope, version, crypto, and ID strictness", () => {
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), envelopeVersion: 2 }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), schemaVersion: 0 }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), schemaVersion: 2 }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), schemaVersion: 2147483648 }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), recordId: "r".repeat(129) }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), recordId: "" }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), recordId: "   " }));
    expectInvalid(() => validateRecordCreateBody({ ...workspaceEnvelope(), workspaceId: "w".repeat(129) }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      sync: { mutationId: "m".repeat(129), localRevision: 1 },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      sync: { mutationId: "mut-1", localRevision: 2147483648 },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      crypto: { ...workspaceEnvelope().crypto, algorithmId: "AES-128-GCM" },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      crypto: { ...workspaceEnvelope().crypto, nonce: "AAAA" },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      crypto: { ...workspaceEnvelope().crypto, authTag: "A".repeat(21) + "B" },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      crypto: { ...workspaceEnvelope().crypto, ciphertext: "AAB" },
    }));
    expectInvalid(() => validateRecordCreateBody({
      ...workspaceEnvelope(),
      crypto: { ...workspaceEnvelope().crypto, keyVersion: 2147483648 },
    }));
  });
});

describe("identity, device, workspace contracts", () => {
  it("validates identity bootstrap and rewrap bodies", () => {
    const body = validateIdentityCreateBody({
      identityPublicKey: POINT,
      keyVersion: 1,
      passwordWrap: passwordWrap(),
      recoveryWrap: recoveryWrap(),
      deviceId: "dev-a",
    });
    expect(body.keyVersion).toBe(1);
    expectInvalid(() => validateIdentityCreateBody({
      identityPublicKey: POINT,
      keyVersion: 2,
      passwordWrap: passwordWrap(),
      recoveryWrap: recoveryWrap(),
      deviceId: "dev-a",
    }));
    expectInvalid(() => validateIdentityCreateBody({
      identityPublicKey: "A".repeat(86) + "B",
      keyVersion: 1,
      passwordWrap: passwordWrap(),
      recoveryWrap: recoveryWrap(),
      deviceId: "dev-a",
    }));
    expectInvalid(() => validateIdentityCreateBody({
      identityPublicKey: POINT,
      keyVersion: 1,
      passwordWrap: passwordWrap(),
      recoveryWrap: recoveryWrap(),
      deviceId: "dev-a",
      extra: 1,
    }));
    expect(validateIdentityRewrapBody({ expectedRevision: 1, passwordWrap: passwordWrap() }).expectedRevision).toBe(1);
    expectInvalid(() => validateIdentityRewrapBody({ expectedRevision: 0, passwordWrap: passwordWrap() }));
    expectInvalid(() => validateIdentityRewrapBody({ expectedRevision: 1, passwordWrap: { ...passwordWrap(), extra: 1 } }));
    expectInvalid(() => validateIdentityRewrapBody({ expectedRevision: 1, passwordWrap: passwordWrap(), deviceId: "dev-a" }));
  });

  it("validates device registration and deletion query", () => {
    expect(validateDeviceRegisterBody({ deviceId: "dev-a" })).toEqual({ deviceId: "dev-a" });
    expectInvalid(() => validateDeviceRegisterBody({ deviceId: "" }));
    expectInvalid(() => validateDeviceRegisterBody({ deviceId: "dev-a", userId: "spoof" }));
    expect(validateDeviceDeleteQuery(new Request("http://localhost/api/devices?deviceId=dev-a"))).toEqual({ deviceId: "dev-a" });
    expectInvalid(() => validateDeviceDeleteQuery(new Request("http://localhost/api/devices")));
    expectInvalid(() => validateDeviceDeleteQuery(new Request("http://localhost/api/devices?deviceId=dev-a&deviceId=dev-b")));
  });

  it("validates workspace bootstrap bodies with account/key pairing", () => {
    expect(validateWorkspaceCreateBody({ workspaceId: "ws-a", workspaceKey: keyBundle("key-ws-a") })).toMatchObject({
      workspaceId: "ws-a",
      accountId: null,
      accountKey: null,
    });
    const withAccount = validateWorkspaceCreateBody({
      workspaceId: "ws-a",
      accountId: "acct-a",
      workspaceKey: keyBundle("key-ws-a"),
      accountKey: keyBundle("key-acct-a"),
    });
    expect(withAccount.accountId).toBe("acct-a");
    expect(withAccount.accountKey?.dataKeyId).toBe("key-acct-a");
    expectInvalid(() => validateWorkspaceCreateBody({
      workspaceId: "ws-a",
      accountId: "acct-a",
      workspaceKey: keyBundle("key-ws-a"),
    }));
    expectInvalid(() => validateWorkspaceCreateBody({
      workspaceId: "ws-a",
      workspaceKey: keyBundle("key-ws-a"),
      accountKey: keyBundle("key-acct-a"),
    }));
    expectInvalid(() => validateWorkspaceCreateBody({
      workspaceId: "ws-a",
      accountId: "acct-a",
      workspaceKey: keyBundle("same"),
      accountKey: keyBundle("same"),
    }));
    expectInvalid(() => validateWorkspaceCreateBody({
      workspaceId: "ws-a",
      workspaceKey: { ...keyBundle("key-ws-a"), extra: 1 },
    }));
    expectInvalid(() => validateWorkspaceCreateBody({
      workspaceId: "",
      workspaceKey: keyBundle("key-ws-a"),
    }));
  });
});

describe("list records query contract", () => {
  it("accepts defaults, cursor, and public limit boundaries", () => {
    expect(validateListRecordsQuery(new Request("http://localhost/api/records?scope=workspace&scopeId=ws-a"))).toEqual({
      scope: "workspace",
      scopeId: "ws-a",
      cursor: null,
      limit: 50,
    });
    expect(validateListRecordsQuery(new Request("http://localhost/api/records?scope=account&scopeId=acct-a&cursor=9007199254740994&limit=100"))).toEqual({
      scope: "account",
      scopeId: "acct-a",
      cursor: "9007199254740994",
      limit: 100,
    });
    expect(validateListRecordsQuery(new Request("http://localhost/api/records?scope=workspace&scopeId=ws-a&limit=1")).limit).toBe(1);
  });

  it("rejects invalid scope, scopeId, cursor, and limits above public 100", () => {
    const base = "http://localhost/api/records";
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=bogus&scopeId=ws-a`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=${"w".repeat(129)}`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&cursor=`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&cursor=-1`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&cursor=abc`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&cursor=99999999999999999999`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&cursor=9223372036854775808`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&limit=0`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&limit=101`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scopeId=ws-a&limit=abc`)));
    expectInvalid(() => validateListRecordsQuery(new Request(`${base}?scope=workspace&scope=account&scopeId=ws-a`)));
  });
});
