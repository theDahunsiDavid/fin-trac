import { isPositiveInt32, isValidId } from "./keyMaterial.js";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result.js";

export type KeyScope = "workspace" | "account";

export const RECORD_KINDS = [
  "workspace",
  "workspace-membership",
  "financial-account",
  "account-share",
  "category",
  "payee",
  "ledger-entry",
  "entry-correction",
  "receipt-allocation",
  "transfer",
  "transfer-correction",
  "source-document",
  "ingest-observation",
  "balance-observation",
  "goal",
  "goal-movement",
  "monthly-budget",
  "recurring-obligation",
  "expected-income",
  "decision-context-snapshot",
  "decision-review",
] as const;

export type RecordKind = (typeof RECORD_KINDS)[number];

export interface CryptoEnvelopePayload {
  algorithmId: string;
  keyVersion: number;
  nonce: string;
  ciphertext: string;
  authTag: string;
}

export interface ClientMutationMetadata {
  mutationId: string;
  localRevision: number;
}

export interface SyncAck {
  mutationId: string;
  recordId: string;
  serverRevision: number;
  serverCursor: string;
}

export interface EncryptedRecordEnvelope {
  envelopeVersion: 1;
  schemaVersion: number;
  recordKind: RecordKind;
  recordId: string;
  workspaceId?: string;
  accountId?: string;
  keyScope: KeyScope;
  crypto: CryptoEnvelopePayload;
  sync: ClientMutationMetadata;
  ack?: SyncAck;
}

const ENVELOPE_KEYS = [
  "envelopeVersion",
  "schemaVersion",
  "recordKind",
  "recordId",
  "workspaceId",
  "accountId",
  "keyScope",
  "crypto",
  "sync",
  "ack",
] as const;

const CRYPTO_KEYS = [
  "algorithmId",
  "keyVersion",
  "nonce",
  "ciphertext",
  "authTag",
] as const;

const SYNC_KEYS = ["mutationId", "localRevision"] as const;

const ACK_KEYS = [
  "mutationId",
  "recordId",
  "serverRevision",
  "serverCursor",
] as const;

const FORBIDDEN_PLAINTEXT_FIELDS = new Set([
  "amount",
  "amounts",
  "balance",
  "balanceMinorUnits",
  "category",
  "categoryId",
  "currency",
  "date",
  "description",
  "destinationAmount",
  "direction",
  "effectiveDate",
  "exchangeRate",
  "expectedDate",
  "kind",
  "limit",
  "minorUnits",
  "name",
  "note",
  "occurredAt",
  "payee",
  "payeeId",
  "postingDate",
  "rate",
  "rawRecord",
  "sourceAmount",
  "startingAmount",
  "status",
  "tags",
  "targetAmount",
  "transactions",
  "categories",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}



function validateAllowedKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  issues: DomainIssue[],
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(record)) {
    if (allowedSet.has(key)) continue;
    const issuePath = path === "" ? key : `${path}.${key}`;
    if (FORBIDDEN_PLAINTEXT_FIELDS.has(key)) {
      issues.push(
        makeIssue(
          "forbidden-plaintext-field",
          `Plaintext finance field "${key}" is not allowed in encrypted envelope metadata.`,
          issuePath,
        ),
      );
    } else {
      issues.push(
        makeIssue(
          "unknown-field",
          `Field "${key}" is not part of the envelope metadata allowlist.`,
          issuePath,
        ),
      );
    }
  }
}

export function validateEnvelope(value: unknown): DomainResult<EncryptedRecordEnvelope> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-envelope", "Encrypted record envelope must be an object.", "envelope"),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  validateAllowedKeys(value, ENVELOPE_KEYS, "envelope", issues);

  if (value.envelopeVersion !== 1) {
    issues.push(
      makeIssue(
        "unsupported-envelope-version",
        "Envelope version must be 1.",
        "envelope.envelopeVersion",
      ),
    );
  }
  if (!isPositiveInt32(value.schemaVersion) || value.schemaVersion !== 1) {
    issues.push(
      makeIssue(
        "unsupported-schema-version",
        "Schema version must be 1.",
        "envelope.schemaVersion",
      ),
    );
  }
  if (
    typeof value.recordKind !== "string" ||
    !(RECORD_KINDS as readonly string[]).includes(value.recordKind)
  ) {
    issues.push(
      makeIssue(
        "invalid-record-kind",
        "Record kind is not a canonical record kind.",
        "envelope.recordKind",
      ),
    );
  }
  if (!isValidId(value.recordId)) {
    issues.push(
      makeIssue(
        "invalid-record-id",
        "Record ID must be a bounded nonblank opaque string (1-128 characters).",
        "envelope.recordId",
      ),
    );
  }
  if (value.workspaceId !== undefined && !isValidId(value.workspaceId)) {
    issues.push(
      makeIssue(
        "invalid-workspace-id",
        "workspaceId must be a bounded nonblank opaque string when present.",
        "envelope.workspaceId",
      ),
    );
  }
  if (value.accountId !== undefined && !isValidId(value.accountId)) {
    issues.push(
      makeIssue(
        "invalid-account-id",
        "accountId must be a bounded nonblank opaque string when present.",
        "envelope.accountId",
      ),
    );
  }
  if (value.keyScope !== "workspace" && value.keyScope !== "account") {
    issues.push(
      makeIssue(
        "invalid-key-scope",
        'Key scope must be "workspace" or "account".',
        "envelope.keyScope",
      ),
    );
  } else if (value.keyScope === "workspace") {
    if (!isValidId(value.workspaceId)) {
      issues.push(
        makeIssue(
          "scope-routing-mismatch",
          "Workspace key scope requires a matching workspaceId.",
          "envelope.workspaceId",
        ),
      );
    }
    if (value.accountId !== undefined) {
      issues.push(
        makeIssue(
          "scope-routing-mismatch",
          "Workspace key scope forbids accountId.",
          "envelope.accountId",
        ),
      );
    }
  } else {
    if (!isValidId(value.accountId)) {
      issues.push(
        makeIssue(
          "scope-routing-mismatch",
          "Account key scope requires a matching accountId.",
          "envelope.accountId",
        ),
      );
    }
    if (value.workspaceId !== undefined) {
      issues.push(
        makeIssue(
          "scope-routing-mismatch",
          "Account key scope forbids workspaceId.",
          "envelope.workspaceId",
        ),
      );
    }
  }

  const crypto = value.crypto;
  if (!isPlainObject(crypto)) {
    issues.push(
      makeIssue("invalid-crypto", "Crypto payload must be an object.", "envelope.crypto"),
    );
  } else {
    validateAllowedKeys(crypto, CRYPTO_KEYS, "envelope.crypto", issues);
    if (!isNonEmptyString(crypto.algorithmId)) {
      issues.push(
        makeIssue(
          "invalid-crypto",
          "algorithmId must be a non-empty opaque string.",
          "envelope.crypto.algorithmId",
        ),
      );
    }
    if (!isPositiveInt32(crypto.keyVersion)) {
      issues.push(
        makeIssue(
          "invalid-key-version",
          "keyVersion must be a positive int32.",
          "envelope.crypto.keyVersion",
        ),
      );
    }
    for (const field of ["nonce", "ciphertext", "authTag"] as const) {
      if (!isNonEmptyString(crypto[field])) {
        issues.push(
          makeIssue(
            "invalid-crypto",
            `${field} must be a non-empty opaque string.`,
            `envelope.crypto.${field}`,
          ),
        );
      }
    }
  }

  const sync = value.sync;
  if (!isPlainObject(sync)) {
    issues.push(
      makeIssue(
        "invalid-sync-metadata",
        "Client mutation metadata must be an object.",
        "envelope.sync",
      ),
    );
  } else {
    validateAllowedKeys(sync, SYNC_KEYS, "envelope.sync", issues);
    if (!isValidId(sync.mutationId)) {
      issues.push(
        makeIssue(
          "invalid-sync-metadata",
          "mutationId must be a bounded nonblank opaque string.",
          "envelope.sync.mutationId",
        ),
      );
    }
    if (!isPositiveInt32(sync.localRevision)) {
      issues.push(
        makeIssue(
          "invalid-local-revision",
          "localRevision must be a positive int32 owned by the client.",
          "envelope.sync.localRevision",
        ),
      );
    }
  }

  if (value.ack !== undefined) {
    const ack = value.ack;
    if (!isPlainObject(ack)) {
      issues.push(
        makeIssue("invalid-ack", "Sync ack must be an object.", "envelope.ack"),
      );
    } else {
      validateAllowedKeys(ack, ACK_KEYS, "envelope.ack", issues);
      if (!isValidId(ack.mutationId)) {
        issues.push(
          makeIssue(
            "invalid-ack",
            "Ack mutationId must be a bounded nonblank opaque string.",
            "envelope.ack.mutationId",
          ),
        );
      } else if (
        isPlainObject(sync) &&
        isValidId(sync.mutationId) &&
        ack.mutationId !== sync.mutationId
      ) {
        issues.push(
          makeIssue(
            "ack-mismatch",
            "Ack mutationId must match the client mutation metadata.",
            "envelope.ack.mutationId",
          ),
        );
      }
      if (!isValidId(ack.recordId)) {
        issues.push(
          makeIssue(
            "invalid-ack",
            "Ack recordId must be a bounded nonblank opaque string.",
            "envelope.ack.recordId",
          ),
        );
      } else if (
        isValidId(value.recordId) &&
        ack.recordId !== value.recordId
      ) {
        issues.push(
          makeIssue(
            "ack-mismatch",
            "Ack recordId must match the envelope recordId.",
            "envelope.ack.recordId",
          ),
        );
      }
      if (!isPositiveInt32(ack.serverRevision)) {
        issues.push(
          makeIssue(
            "invalid-ack",
            "Ack serverRevision must be a positive int32.",
            "envelope.ack.serverRevision",
          ),
        );
      }
      if (!isValidId(ack.serverCursor)) {
        issues.push(
          makeIssue(
            "invalid-ack",
            "Ack serverCursor must be a bounded nonblank opaque string.",
            "envelope.ack.serverCursor",
          ),
        );
      }
    }
  }

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const cryptoValue = value.crypto as Record<string, unknown>;
  const syncValue = value.sync as Record<string, unknown>;
  const envelope: EncryptedRecordEnvelope = {
    envelopeVersion: 1,
    schemaVersion: value.schemaVersion as number,
    recordKind: value.recordKind as RecordKind,
    recordId: value.recordId as string,
    ...(value.workspaceId === undefined
      ? {}
      : { workspaceId: value.workspaceId as string }),
    ...(value.accountId === undefined
      ? {}
      : { accountId: value.accountId as string }),
    keyScope: value.keyScope as KeyScope,
    crypto: {
      algorithmId: cryptoValue.algorithmId as string,
      keyVersion: cryptoValue.keyVersion as number,
      nonce: cryptoValue.nonce as string,
      ciphertext: cryptoValue.ciphertext as string,
      authTag: cryptoValue.authTag as string,
    },
    sync: {
      mutationId: syncValue.mutationId as string,
      localRevision: syncValue.localRevision as number,
    },
    ...(value.ack === undefined
      ? {}
      : {
          ack: {
            mutationId: (value.ack as Record<string, unknown>).mutationId as string,
            recordId: (value.ack as Record<string, unknown>).recordId as string,
            serverRevision: (value.ack as Record<string, unknown>)
              .serverRevision as number,
            serverCursor: (value.ack as Record<string, unknown>)
              .serverCursor as string,
          },
        }),
  };
  return { ok: true, value: envelope };
}

export function createEncryptedRecordEnvelope(
  input: unknown,
): DomainResult<EncryptedRecordEnvelope> {
  return validateEnvelope(input);
}

export function parseEnvelope(json: string): DomainResult<EncryptedRecordEnvelope> {
  if (typeof json !== "string" || json.trim().length === 0) {
    return {
      ok: false,
      issues: [makeIssue("invalid-json", "Serialized envelope must be a non-empty JSON string.", "envelope")],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return {
      ok: false,
      issues: [makeIssue("invalid-json", "Serialized envelope is not valid JSON.", "envelope")],
    };
  }
  return validateEnvelope(parsed);
}

export function serializeEnvelope(
  envelope: EncryptedRecordEnvelope,
): DomainResult<string> {
  const valid = validateEnvelope(envelope);
  if (valid.ok === false) return valid;
  return { ok: true, value: JSON.stringify(valid.value) };
}
