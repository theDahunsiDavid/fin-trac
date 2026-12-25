import { describe, expect, it } from "vitest";
import { reconcileObservations, promoteObservation, validateIngestObservation, type IngestObservation, type SourceDocument } from "./ingestion";
import type { AccessContext } from "./access";
import type { FinancialAccount, Workspace, WorkspaceMembership } from "./ownership";
import type { LedgerEntry } from "./ledger";

const createdAt = "2025-01-01T00:00:00Z";

const accounts: FinancialAccount[] = [
  {
    id: "acct-u1",
    ownerUserId: "u1",
    name: "U1 Bank",
    kind: "bank",
    currency: "NGN",
    status: "active",
    createdAt,
  },
  {
    id: "acct-u2",
    ownerUserId: "u2",
    name: "U2 Bank",
    kind: "bank",
    currency: "NGN",
    status: "active",
    createdAt,
  },
];

const workspaces: Workspace[] = [
  {
    id: "ws-1",
    ownerUserId: "u2",
    name: "Shared",
    reportingCurrency: "NGN",
    createdAt,
  },
];

const memberships: WorkspaceMembership[] = [
  {
    id: "m-1",
    workspaceId: "ws-1",
    userId: "u1",
    role: "member",
    status: "active",
    grantedAt: createdAt,
  },
];

const access: AccessContext = {
  actorUserId: "u1",
  workspaces,
  memberships,
  accounts,
  shares: [
    {
      id: "s-1",
      accountId: "acct-u2",
      workspaceId: "ws-1",
      sharedByUserId: "u2",
      access: "read",
      sharedAt: createdAt,
    },
  ],
  categories: [
    {
      id: "cat-food",
      ownerUserId: "u1",
      name: "Food",
    },
  ],
};

const documents: SourceDocument[] = [
  {
    id: "doc-1",
    ownerUserId: "u1",
    kind: "statement-csv",
    receivedAt: createdAt,
    createdAt,
  },
];

function observation(
  id: string,
  overrides: Partial<IngestObservation> = {},
): IngestObservation {
  return {
    id,
    sourceDocumentId: "doc-1",
    ownerUserId: "u1",
    sourceRecordId: `rec-${id}`,
    provider: "test-bank",
    externalTransactionId: `ext-${id}`,
    parserVersion: "1.0.0",
    accountId: "acct-u1",
    proposedKind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits: "1000" },
    effectiveDate: "2025-01-10",
    description: "Imported expense",
    rawRecord: { original: true },
    ...overrides,
  };
}

function existingImportedEntry(
  id: string,
  provenance: Extract<LedgerEntry["provenance"], { kind: "import" }>,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return {
    id,
    accountId: "acct-u1",
    kind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits: "1000" },
    effectiveDate: "2025-01-09",
    description: "Existing imported",
    recordedAt: createdAt,
    createdBy: "u1",
    provenance,
    ...overrides,
  };
}

describe("ingestion reconciliation", () => {
  it("auto-promotes a valid owner observation and returns sorted decisions without mutating inputs", () => {
    const observations = [
      observation("obs-b", { amount: { currency: "NGN", minorUnits: "2000" } }),
      observation("obs-a", { externalTransactionId: "ext-a", sourceRecordId: "rec-a" }),
    ];
    const snapshot = structuredClone(observations);
    const result = reconcileObservations({
      observations,
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual([
        {
          observationId: "obs-a",
          decision: "auto-promote",
          reasons: [],
          candidateEntryIds: [],
        },
        {
          observationId: "obs-b",
          decision: "auto-promote",
          reasons: [],
          candidateEntryIds: [],
        },
      ]);
    }
    expect(observations).toEqual(snapshot);
  });

  it("suppresses duplicates by source document record and by stable external identity", () => {
    const existing = existingImportedEntry("e-existing", {
      kind: "import",
      sourceDocumentId: "doc-1",
      observationId: "obs-old",
      sourceRecordId: "rec-obs-a",
      provider: "test-bank",
      externalTransactionId: "ext-1",
    });
    const byRecord = reconcileObservations({
      observations: [observation("obs-a")],
      existingEntries: [existing],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(byRecord.ok).toBe(true);
    if (byRecord.ok) {
      expect(byRecord.value[0]).toMatchObject({
        decision: "duplicate",
        reasons: ["duplicate-source-record"],
      });
    }

    const byStableId = reconcileObservations({
      observations: [
        observation("obs-a", {
          sourceRecordId: "rec-different",
          externalTransactionId: "ext-1",
        }),
      ],
      existingEntries: [existing],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(byStableId.ok).toBe(true);
    if (byStableId.ok) {
      expect(byStableId.value[0]).toMatchObject({
        decision: "duplicate",
        reasons: ["duplicate-stable-id"],
      });
    }

    const batch = reconcileObservations({
      observations: [
        observation("obs-a", { sourceRecordId: "rec-shared" }),
        observation("obs-b", { sourceRecordId: "rec-shared" }),
        observation("obs-c", {
          sourceRecordId: "rec-c",
          externalTransactionId: undefined,
        }),
      ],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(batch.ok).toBe(true);
    if (batch.ok) {
      expect(batch.value.map((item) => [item.observationId, item.decision])).toEqual([
        ["obs-a", "auto-promote"],
        ["obs-b", "duplicate"],
        ["obs-c", "review"],
      ]);
      expect(batch.value[2].reasons).toEqual(["missing-stable-id"]);
    }
  });

  it("routes missing stable IDs, transfer candidates, refund candidates, and unknown kinds to review", () => {
    const result = reconcileObservations({
      observations: [
        observation("obs-missing-id", { externalTransactionId: undefined }),
        observation("obs-transfer", { proposedKind: "transfer-candidate" }),
        observation("obs-refund", { proposedKind: "refund-candidate" }),
        observation("obs-unknown", { proposedKind: "unknown" }),
      ],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((item) => [item.observationId, item.reasons])).toEqual([
        ["obs-missing-id", ["missing-stable-id"]],
        ["obs-refund", ["refund-candidate"]],
        ["obs-transfer", ["transfer-candidate"]],
        ["obs-unknown", ["unknown-kind"]],
      ]);
      for (const decision of result.value) expect(decision.decision).toBe("review");
    }
  });

  it("returns review with sorted candidate IDs for possible matches", () => {
    const existingA = existingImportedEntry(
      "e-b",
      {
        kind: "import",
        sourceDocumentId: "doc-other",
        observationId: "obs-old-b",
        sourceRecordId: "rec-old-b",
        provider: "other-bank",
        externalTransactionId: "other-ext",
      },
      { effectiveDate: "2025-01-01" },
    );
    const existingB = existingImportedEntry(
      "e-a",
      {
        kind: "import",
        sourceDocumentId: "doc-other",
        observationId: "obs-old-a",
        sourceRecordId: "rec-old-a",
        provider: "other-bank",
        externalTransactionId: "other-ext-2",
      },
      { effectiveDate: "2025-01-02" },
    );
    const result = reconcileObservations({
      observations: [observation("obs-a", { effectiveDate: "2025-01-10" })],
      existingEntries: [existingA, existingB],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]).toEqual({
        observationId: "obs-a",
        decision: "review",
        reasons: ["possible-match"],
        candidateEntryIds: ["e-a", "e-b"],
      });
    }
  });

  it("denies shared-read and foreign-owner observations without leaking candidates", () => {
    const existingCandidate = existingImportedEntry("e-candidate", {
      kind: "import",
      sourceDocumentId: "doc-other",
      observationId: "obs-old",
      sourceRecordId: "rec-old",
      provider: "other-bank",
      externalTransactionId: "other-ext",
    });
    const sharedRead = reconcileObservations({
      observations: [
        observation("obs-shared", { accountId: "acct-u2" }),
        observation("obs-foreign", { ownerUserId: "u2", accountId: "acct-u2" }),
      ],
      existingEntries: [existingCandidate],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(sharedRead.ok).toBe(true);
    if (sharedRead.ok) {
      for (const decision of sharedRead.value) {
        expect(decision).toMatchObject({
          decision: "review",
          reasons: ["access-denied"],
          candidateEntryIds: [],
        });
      }
    }

    const missingAccount = reconcileObservations({
      observations: [observation("obs-no-account", { accountId: undefined })],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(missingAccount.ok).toBe(true);
    if (missingAccount.ok) {
      expect(missingAccount.value[0]).toMatchObject({
        decision: "review",
        reasons: ["missing-account"],
      });
    }
  });

  it("rejects invalid observations deterministically", () => {
    const invalid = reconcileObservations({
      observations: [
        observation("obs-a", {
          amount: { currency: "NGN", minorUnits: "0" },
          effectiveDate: "2025-02-29",
        }),
      ],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(invalid.ok).toBe(false);
  });
});

describe("observation promotion", () => {
  it("promotes an eligible observation into an immutable entry with import provenance", () => {
    const obs = observation("obs-a", {
      categoryId: "cat-food",
      occurredAt: "2025-01-10T08:30:00+01:00",
      postingDate: "2025-01-11",
    });
    const result = promoteObservation({
      observation: obs,
      entryId: "entry-1",
      actorUserId: "u1",
      access,
      existingEntries: [],
      existingSourceDocuments: documents,
      recordedAt: "2025-01-12T00:00:00Z",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        id: "entry-1",
        accountId: "acct-u1",
        kind: "expense",
        direction: "outflow",
        amount: { currency: "NGN", minorUnits: "1000" },
        effectiveDate: "2025-01-10",
        occurredAt: "2025-01-10T08:30:00+01:00",
        postingDate: "2025-01-11",
        description: "Imported expense",
        categoryId: "cat-food",
        recordedAt: "2025-01-12T00:00:00Z",
        createdBy: "u1",
        provenance: {
          kind: "import",
          sourceDocumentId: "doc-1",
          observationId: "obs-a",
          sourceRecordId: "rec-obs-a",
          provider: "test-bank",
          externalTransactionId: "ext-obs-a",
        },
      });
    }
  });

  it("refuses review-only, duplicate, and shared-read promotions", () => {
    const reviewOnly = promoteObservation({
      observation: observation("obs-a", { externalTransactionId: undefined }),
      entryId: "entry-1",
      actorUserId: "u1",
      access,
      existingEntries: [],
      existingSourceDocuments: documents,
      recordedAt: createdAt,
    });
    expect(reviewOnly.ok).toBe(false);

    const existing = existingImportedEntry("e-existing", {
      kind: "import",
      sourceDocumentId: "doc-1",
      observationId: "obs-old",
      sourceRecordId: "rec-old",
      provider: "test-bank",
      externalTransactionId: "ext-obs-a",
    });
    const duplicate = promoteObservation({
      observation: observation("obs-a"),
      entryId: "entry-2",
      actorUserId: "u1",
      access,
      existingEntries: [existing],
      existingSourceDocuments: documents,
      recordedAt: createdAt,
    });
    expect(duplicate.ok).toBe(false);

    const sharedRead = promoteObservation({
      observation: observation("obs-shared", { accountId: "acct-u2" }),
      entryId: "entry-3",
      actorUserId: "u1",
      access,
      existingEntries: [],
      existingSourceDocuments: documents,
      recordedAt: createdAt,
    });
    expect(sharedRead.ok).toBe(false);
  });
});

describe("ingestion regression hardening", () => {
  it("rejects actor/access mismatches before reconciliation or candidate exposure", () => {
    const accountsWithSecond = [
      ...accounts,
      {
        id: "acct-u1b",
        ownerUserId: "u1",
        name: "U1 Second",
        kind: "bank" as const,
        currency: "NGN" as const,
        status: "active" as const,
        createdAt,
      },
    ];
    const leakedCandidate = existingImportedEntry(
      "e-leak",
      {
        kind: "import",
        sourceDocumentId: "doc-other",
        observationId: "obs-old",
        sourceRecordId: "rec-old",
        provider: "other-bank",
        externalTransactionId: "other-ext",
      },
      { effectiveDate: "2025-01-01" },
    );
    const mismatched = reconcileObservations({
      observations: [
        observation("obs-mismatch", {
          ownerUserId: "u2",
          accountId: "acct-u1",
        }),
      ],
      existingEntries: [leakedCandidate],
      existingSourceDocuments: documents,
      actorUserId: "u2",
      access: { ...access, actorUserId: "u1", accounts: accountsWithSecond },
    });
    expect(mismatched.ok).toBe(false);
    if (!mismatched.ok) {
      expect(
        mismatched.issues.some((issue) => issue.code === "access-actor-mismatch"),
      ).toBe(true);
    }

    const promoteMismatched = promoteObservation({
      observation: observation("obs-mismatch", {
        ownerUserId: "u2",
        accountId: "acct-u1",
      }),
      entryId: "entry-mismatch",
      actorUserId: "u2",
      access: { ...access, actorUserId: "u1", accounts: accountsWithSecond },
      existingEntries: [],
      existingSourceDocuments: documents,
      recordedAt: createdAt,
    });
    expect(promoteMismatched.ok).toBe(false);
    if (!promoteMismatched.ok) {
      expect(
        promoteMismatched.issues.some(
          (issue) => issue.code === "access-actor-mismatch",
        ),
      ).toBe(true);
    }
  });

  it("rejects direction mismatches instead of returning auto-promote", () => {
    const result = reconcileObservations({
      observations: [
        observation("obs-income-outflow", {
          proposedKind: "income",
          direction: "outflow",
        }),
        observation("obs-expense-inflow", {
          proposedKind: "expense",
          direction: "inflow",
          amount: { currency: "NGN", minorUnits: "2000" },
        }),
      ],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((item) => [item.observationId, item.decision, item.reasons])).toEqual([
        ["obs-expense-inflow", "review", ["direction-mismatch"]],
        ["obs-income-outflow", "review", ["direction-mismatch"]],
      ]);
    }
  });

  it("validates source document existence, ownership, and account consistency", () => {
    const otherOwnerDoc: SourceDocument = {
      id: "doc-u2",
      ownerUserId: "u2",
      kind: "statement-csv",
      receivedAt: createdAt,
      createdAt,
    };
    const otherAccountDoc: SourceDocument = {
      id: "doc-other-account",
      ownerUserId: "u1",
      kind: "statement-csv",
      accountId: "acct-u2",
      receivedAt: createdAt,
      createdAt,
    };
    const docs = [...documents, otherOwnerDoc, otherAccountDoc];
    const result = reconcileObservations({
      observations: [
        observation("obs-missing-doc", { sourceDocumentId: "missing-doc" }),
        observation("obs-wrong-owner", { sourceDocumentId: "doc-u2" }),
        observation("obs-wrong-account", {
          sourceDocumentId: "doc-other-account",
          amount: { currency: "NGN", minorUnits: "3000" },
        }),
      ],
      existingEntries: [],
      existingSourceDocuments: docs,
      actorUserId: "u1",
      access,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((item) => [item.observationId, item.reasons])).toEqual([
        ["obs-missing-doc", ["missing-source-document"]],
        ["obs-wrong-account", ["source-document-account-mismatch"]],
        ["obs-wrong-owner", ["source-document-owner-mismatch"]],
      ]);
    }

    const promoteWithoutDoc = promoteObservation({
      observation: observation("obs-no-doc", { sourceDocumentId: "missing-doc" }),
      entryId: "entry-no-doc",
      actorUserId: "u1",
      access,
      existingEntries: [],
      existingSourceDocuments: documents,
      recordedAt: createdAt,
    });
    expect(promoteWithoutDoc.ok).toBe(false);
  });

  it("suppresses source-record duplicates across the owner's accounts and rejects promotion ID collisions", () => {
    const accountB = {
      id: "acct-u1b",
      ownerUserId: "u1",
      name: "U1 Second",
      kind: "bank" as const,
      currency: "NGN" as const,
      status: "active" as const,
      createdAt,
    };
    const existing = existingImportedEntry("e-imported", {
      kind: "import",
      sourceDocumentId: "doc-1",
      observationId: "obs-old",
      sourceRecordId: "rec-obs-a",
      provider: "test-bank",
      externalTransactionId: "ext-old",
    });
    const accessWithSecondAccount: AccessContext = {
      ...access,
      accounts: [...accounts, accountB],
    };
    const duplicateAcrossAccounts = reconcileObservations({
      observations: [
        observation("obs-a", { accountId: "acct-u1b" }),
      ],
      existingEntries: [existing],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access: accessWithSecondAccount,
    });
    expect(duplicateAcrossAccounts.ok).toBe(true);
    if (duplicateAcrossAccounts.ok) {
      expect(duplicateAcrossAccounts.value[0]).toMatchObject({
        decision: "duplicate",
        reasons: ["duplicate-source-record"],
      });
    }

    const existingIdCollision: LedgerEntry = {
      id: "entry-1",
      accountId: "acct-u1",
      kind: "income",
      direction: "inflow",
      amount: { currency: "NGN", minorUnits: "9999" },
      effectiveDate: "2025-01-01",
      description: "Existing ID holder",
      recordedAt: createdAt,
      createdBy: "u1",
      provenance: { kind: "manual" },
    };
    const collision = promoteObservation({
      observation: observation("obs-a"),
      entryId: "entry-1",
      actorUserId: "u1",
      access,
      existingEntries: [existingIdCollision],
      existingSourceDocuments: documents,
      recordedAt: createdAt,
    });
    expect(collision.ok).toBe(false);
    if (!collision.ok) {
      expect(collision.issues.some((issue) => issue.code === "duplicate-entry-id")).toBe(
        true,
      );
    }
  });
});

describe("ingestion promotion applicability hardening", () => {
  it("routes account currency mismatches and missing categories to review", () => {
    const result = reconcileObservations({
      observations: [
        observation("obs-usd-on-ngn", {
          amount: { currency: "USD", minorUnits: "1000" },
        }),
        observation("obs-missing-category", {
          categoryId: "cat-missing",
          amount: { currency: "NGN", minorUnits: "2000" },
        }),
      ],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access: {
        ...access,
        actorUserId: "u1",
        categories: [
          { id: "cat-food", ownerUserId: "u1", name: "Food" },
        ],
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((item) => [item.observationId, item.reasons])).toEqual([
        ["obs-missing-category", ["missing-category"]],
        ["obs-usd-on-ngn", ["account-currency-mismatch"]],
      ]);
    }
  });
});

describe("ingestion second-pass regression hardening", () => {
  it("requires category ownership and category context for observations with categories", () => {
    const foreignCategory = reconcileObservations({
      observations: [observation("obs-foreign-cat", { categoryId: "cat-food" })],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access: {
        ...access,
        categories: [{ id: "cat-food", ownerUserId: "u2", name: "Food" }],
      },
    });
    expect(foreignCategory.ok).toBe(true);
    if (foreignCategory.ok) {
      expect(foreignCategory.value[0]).toMatchObject({
        decision: "review",
        reasons: ["category-access-denied"],
      });
    }

    const missingContext = reconcileObservations({
      observations: [observation("obs-no-cat-context", { categoryId: "cat-food" })],
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access: { ...access, categories: undefined },
    });
    expect(missingContext.ok).toBe(true);
    if (missingContext.ok) {
      expect(missingContext.value[0]).toMatchObject({
        decision: "review",
        reasons: ["missing-category-context"],
      });
    }

    const promoteForeign = promoteObservation({
      observation: observation("obs-foreign-cat", { categoryId: "cat-food" }),
      entryId: "entry-foreign-cat",
      actorUserId: "u1",
      access: {
        ...access,
        categories: [{ id: "cat-food", ownerUserId: "u2", name: "Food" }],
      },
      existingEntries: [],
      existingSourceDocuments: documents,
      recordedAt: createdAt,
    });
    expect(promoteForeign.ok).toBe(false);
  });

  it("does not let invalid observations suppress later valid duplicates in a batch", () => {
    const observations = [
      observation("obs-bad", {
        sourceRecordId: "rec-shared",
        proposedKind: "unknown",
      }),
      observation("obs-good", {
        sourceRecordId: "rec-shared",
        externalTransactionId: "ext-good",
        amount: { currency: "NGN", minorUnits: "2000" },
      }),
      observation("obs-bad-stable", {
        sourceRecordId: "rec-shared-stable",
        externalTransactionId: "ext-shared",
        direction: "inflow",
      }),
      observation("obs-good-stable", {
        sourceRecordId: "rec-other",
        externalTransactionId: "ext-shared",
        amount: { currency: "NGN", minorUnits: "3000" },
      }),
      observation("obs-invalid-a", {
        sourceRecordId: "rec-invalid-pair",
        externalTransactionId: undefined,
      }),
      observation("obs-invalid-b", {
        sourceRecordId: "rec-invalid-pair",
        externalTransactionId: undefined,
        amount: { currency: "NGN", minorUnits: "4000" },
      }),
    ];
    const forward = reconcileObservations({
      observations,
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    const reversed = reconcileObservations({
      observations: [...observations].reverse(),
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(forward.ok).toBe(true);
    expect(reversed.ok).toBe(true);
    if (!forward.ok || !reversed.ok) return;
    expect(reversed.value).toEqual(forward.value);
    expect(
      forward.value.map((item) => [item.observationId, item.decision, item.reasons]),
    ).toEqual([
      ["obs-bad", "review", ["unknown-kind"]],
      ["obs-bad-stable", "review", ["direction-mismatch"]],
      ["obs-good", "auto-promote", []],
      ["obs-good-stable", "auto-promote", []],
      ["obs-invalid-a", "review", ["missing-stable-id"]],
      ["obs-invalid-b", "review", ["missing-stable-id"]],
    ]);
  });

  it("excludes invalid observations from batch ambiguity checks", () => {
    const observations = [
      observation("obs-valid", {
        amount: { currency: "NGN", minorUnits: "1000" },
        externalTransactionId: "ext-valid",
      }),
      observation("obs-missing-doc", {
        sourceDocumentId: "missing-doc",
        amount: { currency: "NGN", minorUnits: "1000" },
        externalTransactionId: "ext-missing-doc",
      }),
      observation("obs-wrong-currency", {
        amount: { currency: "USD", minorUnits: "1000" },
        externalTransactionId: "ext-wrong-currency",
      }),
      observation("obs-bad-direction", {
        direction: "inflow",
        amount: { currency: "NGN", minorUnits: "1000" },
        externalTransactionId: "ext-bad-direction",
      }),
    ];
    const forward = reconcileObservations({
      observations,
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    const reversed = reconcileObservations({
      observations: [...observations].reverse(),
      existingEntries: [],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(forward.ok).toBe(true);
    expect(reversed.ok).toBe(true);
    if (!forward.ok || !reversed.ok) return;
    expect(reversed.value).toEqual(forward.value);
    expect(
      forward.value.find((item) => item.observationId === "obs-valid"),
    ).toMatchObject({ decision: "auto-promote", reasons: [] });
    expect(
      forward.value.find((item) => item.observationId === "obs-missing-doc"),
    ).toMatchObject({ decision: "review", reasons: ["missing-source-document"] });
    expect(
      forward.value.find((item) => item.observationId === "obs-wrong-currency"),
    ).toMatchObject({ decision: "review", reasons: ["account-currency-mismatch"] });
    expect(
      forward.value.find((item) => item.observationId === "obs-bad-direction"),
    ).toMatchObject({ decision: "review", reasons: ["direction-mismatch"] });
  });

  it("detects source-record duplicates even when the existing entry account is omitted from access accounts", () => {
    const existingOnOmittedAccount = existingImportedEntry(
      "e-omitted",
      {
        kind: "import",
        sourceDocumentId: "doc-1",
        observationId: "obs-old",
        sourceRecordId: "rec-obs-a",
        provider: "test-bank",
        externalTransactionId: "ext-old",
      },
      { accountId: "acct-omitted" },
    );
    const result = reconcileObservations({
      observations: [observation("obs-a")],
      existingEntries: [existingOnOmittedAccount],
      existingSourceDocuments: documents,
      actorUserId: "u1",
      access,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]).toMatchObject({
        decision: "duplicate",
        reasons: ["duplicate-source-record"],
      });
    }
  });

  it("clones observation validation output away from caller raw records", () => {
    const input = observation("obs-clone", {
      rawRecord: { nested: { keep: true } },
    });
    const validated = validateIngestObservation(input);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    (input.rawRecord.nested as { keep: boolean }).keep = false;
    expect(
      (validated.value.rawRecord.nested as { keep: boolean }).keep,
    ).toBe(true);
  });
});
