import { describe, expect, it } from "vitest";
import { datesWithinMonth } from "./dates";
import { sumMinorUnits } from "./money";
import { validateCategory, type Category, type FinancialAccount } from "./ownership";
import { visibleAccounts, type AccessContext } from "./access";
import {
  foldEntryCorrections,
  foldLedger,
  validateEffectiveLedger,
  validateLedgerEntry,
  type EntryCorrection,
  type LedgerEntry,
  type ReceiptAllocation,
} from "./ledger";
import { projectLedger } from "./projections";
import {
  buildTransferLegEffectiveEntries,
  foldTransfers,
} from "./transfers";
import {
  reconcileObservations,
  validateIngestObservation,
  type IngestObservation,
  type SourceDocument,
} from "./ingestion";
import {
  validateRecurringObligation,
  type RecurringObligation,
} from "./planning";
import {
  planLegacyImport,
  type LegacyImportIdFactory,
  type LegacyImportRequest,
} from "./legacyImport/planner";
import { createDecisionContextSnapshot } from "./decision";
import { makeIssue, sortIssues } from "./result";

const recordedAt = "2025-01-10T10:00:00Z";

const account: FinancialAccount = {
  id: "acct-ngn",
  ownerUserId: "u1",
  name: "GT Bank",
  kind: "bank",
  currency: "NGN",
  status: "active",
  createdAt: "2025-01-01T00:00:00Z",
};

const categories: Category[] = [
  { id: "cat-food", ownerUserId: "u1", name: "Food" },
  { id: "cat-transport", ownerUserId: "u1", name: "Transport" },
];

function ledgerContext(overrides: { categories?: Category[] } = {}) {
  return {
    accounts: [account],
    categories: overrides.categories ?? categories,
  };
}

function sparseArray<T>(
  entries: readonly { index: number; value: T }[],
  length: number,
): T[] {
  const result = new Array<T>(length);
  for (const entry of entries) result[entry.index] = entry.value;
  return result;
}

function expenseEntry(
  id: string,
  minorUnits = "1000",
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return {
    id,
    accountId: "acct-ngn",
    kind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits },
    effectiveDate: "2025-01-10",
    description: "Entry",
    recordedAt,
    createdBy: "u1",
    provenance: { kind: "manual" },
    ...overrides,
  };
}

function alloc(
  id: string,
  entryId: string,
  categoryId: string,
  minorUnits: string,
  currency = "NGN",
): ReceiptAllocation {
  return {
    id,
    entryId,
    categoryId,
    amount: { currency, minorUnits },
  };
}

function replaceCorrection(
  allocations?: ReceiptAllocation[],
): EntryCorrection {
  return {
    kind: "replace",
    id: "c1",
    targetEntryId: "e1",
    recordedAt,
    createdBy: "u1",
    replacement: {
      amount: { currency: "NGN", minorUnits: "1200" },
      effectiveDate: "2025-01-12",
      description: "Corrected",
      ...(allocations === undefined ? {} : { allocations }),
    },
  };
}

function legacyEntry(rawRecord: Record<string, unknown>): LedgerEntry {
  return expenseEntry("e-legacy", "1000", {
    provenance: {
      kind: "legacy-backup",
      sourceDocumentId: "doc-1",
      legacyTransactionId: "legacy-tx-1",
      legacyCategoryName: "Food",
      legacyType: "debit",
      legacyDate: "2025-01-05",
      legacyCreatedAt: recordedAt,
      legacyUpdatedAt: recordedAt,
      rawRecord,
    },
  });
}

function observation(
  rawRecord: Record<string, unknown> = { original: true },
): IngestObservation {
  return {
    id: "obs-1",
    sourceDocumentId: "doc-1",
    ownerUserId: "u1",
    sourceRecordId: "rec-1",
    provider: "test-bank",
    externalTransactionId: "ext-1",
    parserVersion: "1.0.0",
    accountId: "acct-ngn",
    proposedKind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits: "1000" },
    effectiveDate: "2025-01-10",
    description: "Imported expense",
    rawRecord,
  };
}

function sourceDocument(): SourceDocument {
  return {
    id: "doc-1",
    ownerUserId: "u1",
    kind: "statement-csv",
    receivedAt: recordedAt,
    createdAt: recordedAt,
  };
}

function reconcileAccess(): AccessContext {
  return {
    actorUserId: "u1",
    workspaces: [],
    memberships: [],
    accounts: [account],
    shares: [],
    categories,
  };
}

function obligation(): RecurringObligation {
  return {
    id: "obl-1",
    ownerUserId: "u1",
    name: "Rent",
    amount: { currency: "NGN", minorUnits: "150000" },
    dueDay: 31,
    status: "active",
  };
}

function idFactory(): LegacyImportIdFactory {
  return {
    sourceDocumentId: () => "doc-legacy-1",
    categoryId: (category) => `cat-${category.legacyId ?? category.name}`,
    entryId: (transaction) => `entry-${transaction.legacyId}`,
  };
}

function legacyRequest(
  overrides: Partial<LegacyImportRequest> = {},
): LegacyImportRequest {
  return {
    actorUserId: "u1",
    destinationAccount: account,
    access: reconcileAccess(),
    existingSourceDocuments: [],
    existingCategories: [],
    existingEntries: [],
    idFactory: idFactory(),
    recordedAt: "2025-03-01T12:00:00Z",
    ...overrides,
  };
}

function legacyTx(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "legacy-tx-1",
    date: "2025-02-15",
    description: "Test",
    amount: 5,
    currency: "NGN",
    type: "debit",
    category: "Food",
    createdAt: "2025-02-15T12:00:00Z",
    updatedAt: "2025-02-15T12:00:00Z",
    ...overrides,
  };
}

function snapshotInput(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    asOfDate: "2025-01-31",
    month: "2025-01",
    reportingCurrency: "NGN",
    generatedAt: recordedAt,
    accountBalances: [],
    budgetStatuses: [],
    goals: [],
    obligations: [],
    expectedIncome: [],
    recentCashFlow: [],
    priorDecisions: [],
    exchangeRates: [],
    warnings: [],
  };
}

describe("shadowed allocation metadata validation", () => {
  it("still allows reversing a legitimately split entry", () => {
    const original = expenseEntry("e1", "1000");
    const allocations = [
      alloc("a1", "e1", "cat-food", "600"),
      alloc("a2", "e1", "cat-transport", "400"),
    ];
    const result = foldLedger(
      {
        entries: [original],
        corrections: [
          {
            kind: "reverse",
            id: "c1",
            targetEntryId: "e1",
            recordedAt,
            createdBy: "u1",
          },
        ],
        allocations,
      },
      ledgerContext(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entries[0]).toMatchObject({
      reversed: true,
      amount: { currency: "NGN", minorUnits: "0" },
    });
    expect(result.value.allocations).toEqual([]);
  });

  it("rejects a shadowed original allocation with the wrong currency", () => {
    const result = foldLedger(
      {
        entries: [expenseEntry("e1", "1000")],
        corrections: [replaceCorrection([alloc("a3", "e1", "cat-food", "1200")])],
        allocations: [alloc("a1", "e1", "cat-food", "1000", "USD")],
      },
      ledgerContext(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.code === "currency-mismatch")).toBe(
        true,
      );
    }
  });

  it("rejects a shadowed original allocation set whose sum does not match the original amount", () => {
    const result = foldLedger(
      {
        entries: [expenseEntry("e1", "1000")],
        corrections: [replaceCorrection([alloc("a3", "e1", "cat-food", "1200")])],
        allocations: [
          alloc("a1", "e1", "cat-food", "600"),
          alloc("a2", "e1", "cat-transport", "300"),
        ],
      },
      ledgerContext(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.issues.some((issue) => issue.code === "allocation-sum-mismatch"),
      ).toBe(true);
    }
  });

  it("rejects duplicate IDs among shadowed originals and collisions with replacements", () => {
    const duplicateOriginals = foldLedger(
      {
        entries: [expenseEntry("e1", "1000")],
        corrections: [replaceCorrection([alloc("a3", "e1", "cat-food", "1200")])],
        allocations: [
          alloc("a1", "e1", "cat-food", "600"),
          alloc("a1", "e1", "cat-transport", "400"),
        ],
      },
      ledgerContext(),
    );
    expect(duplicateOriginals.ok).toBe(false);
    if (!duplicateOriginals.ok) {
      expect(
        duplicateOriginals.issues.some(
          (issue) => issue.code === "duplicate-allocation-id",
        ),
      ).toBe(true);
    }

    const collidesWithReplacement = foldLedger(
      {
        entries: [expenseEntry("e1", "1000")],
        corrections: [replaceCorrection([alloc("a1", "e1", "cat-food", "1200")])],
        allocations: [alloc("a1", "e1", "cat-food", "1000")],
      },
      ledgerContext(),
    );
    expect(collidesWithReplacement.ok).toBe(false);
    if (!collidesWithReplacement.ok) {
      expect(
        collidesWithReplacement.issues.some(
          (issue) => issue.code === "duplicate-allocation-id",
        ),
      ).toBe(true);
    }
  });

  it("rejects sum mismatches in superseded replacement allocations", () => {
    const superseded: EntryCorrection = {
      kind: "replace",
      id: "c1",
      targetEntryId: "e1",
      recordedAt,
      createdBy: "u1",
      replacement: {
        amount: { currency: "NGN", minorUnits: "1200" },
        effectiveDate: "2025-01-11",
        description: "Superseded",
        allocations: [alloc("a2", "e1", "cat-food", "900")],
      },
    };
    const current = replaceCorrection([alloc("a3", "e1", "cat-food", "1200")]);
    const result = foldLedger(
      {
        entries: [expenseEntry("e1", "1000")],
        corrections: [superseded, { ...current, id: "c2", supersedes: "c1" }],
      },
      ledgerContext(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.issues.some((issue) => issue.code === "allocation-sum-mismatch"),
      ).toBe(true);
    }
  });

  it("rejects shadowed original allocations with unknown categories when category context is provided", () => {
    const result = foldLedger(
      {
        entries: [expenseEntry("e1", "1000")],
        corrections: [replaceCorrection([alloc("a3", "e1", "cat-transport", "1200")])],
        allocations: [alloc("a1", "e1", "cat-food", "1000")],
      },
      ledgerContext({ categories: [categories[1]] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.code === "missing-category")).toBe(
        true,
      );
    }
  });
});

describe("sparse direct-JavaScript arrays do not throw", () => {
  it("hardens foundational helpers", () => {
    expect(() =>
      datesWithinMonth(sparseArray([{ index: 1, value: "2025-01-05" }], 2), "2025-01"),
    ).not.toThrow();
    const datesResult = datesWithinMonth(
      sparseArray([{ index: 1, value: "2025-01-05" }], 2),
      "2025-01",
    );
    expect(datesResult.ok).toBe(false);

    const sumResult = sumMinorUnits(sparseArray([{ index: 1, value: "10" }], 2));
    expect(sumResult.ok).toBe(false);

    const sparseIssues = sparseArray(
      [{ index: 0, value: makeIssue("a", "first") }],
      2,
    );
    expect(() => sortIssues(sparseIssues)).not.toThrow();
  });

  it("hardens ownership and access collection handling", () => {
    const categoryResult = validateCategory({
      id: "cat-1",
      ownerUserId: "u1",
      name: "Food",
      aliases: sparseArray([{ index: 1, value: "groceries" }], 2),
    });
    expect(categoryResult.ok).toBe(false);

    const workspace = {
      id: "ws-1",
      ownerUserId: "u2",
      name: "Shared",
      reportingCurrency: "NGN",
      createdAt: "2025-01-01T00:00:00Z",
    };
    const membership = {
      id: "m-1",
      workspaceId: "ws-1",
      userId: "u1",
      role: "member" as const,
      status: "active" as const,
      grantedAt: "2025-01-01T00:00:00Z",
    };
    const share = {
      id: "s-1",
      accountId: account.id,
      workspaceId: "ws-1",
      sharedByUserId: "u1",
      access: "read" as const,
      sharedAt: "2025-01-01T00:00:00Z",
    };
    const ctx: AccessContext = {
      actorUserId: "u1",
      workspaces: [workspace],
      memberships: [membership],
      accounts: sparseArray([{ index: 0, value: account }], 2),
      shares: [share],
    };
    expect(() =>
      visibleAccounts(ctx, { kind: "workspace", workspaceId: "ws-1" }),
    ).not.toThrow();
    expect(visibleAccounts(ctx, { kind: "workspace", workspaceId: "ws-1" })).toEqual([
      account,
    ]);
  });

  it("hardens ledger and projection validators", () => {
    const sparseTagsResult = validateLedgerEntry(
      expenseEntry("e1", "1000", {
        tags: sparseArray([{ index: 1, value: "x" }], 2),
      }),
    );
    expect(sparseTagsResult.ok).toBe(false);

    expect(() =>
      foldEntryCorrections(sparseArray([], 2), []),
    ).not.toThrow();
    expect(foldEntryCorrections(sparseArray([], 2), []).ok).toBe(false);
    expect(
      foldEntryCorrections(
        [expenseEntry("e1", "1000")],
        sparseArray([], 2) as EntryCorrection[],
      ).ok,
    ).toBe(false);

    const sparseEntries = sparseArray(
      [{ index: 0, value: expenseEntry("e1", "1000") }],
      2,
    );
    expect(() => foldLedger({ entries: sparseEntries }, ledgerContext())).not.toThrow();
    expect(foldLedger({ entries: sparseEntries }, ledgerContext()).ok).toBe(false);

    const sparseAllocations = sparseArray(
      [{ index: 0, value: alloc("a1", "e1", "cat-food", "1000") }],
      2,
    );
    expect(() =>
      foldLedger(
        { entries: [expenseEntry("e1", "1000")], allocations: sparseAllocations },
        ledgerContext(),
      ),
    ).not.toThrow();
    expect(
      foldLedger(
        { entries: [expenseEntry("e1", "1000")], allocations: sparseAllocations },
        ledgerContext(),
      ).ok,
    ).toBe(false);

    const sparseReplacementAllocations = sparseArray(
      [{ index: 0, value: alloc("a3", "e1", "cat-food", "1200") }],
      2,
    );
    expect(() =>
      foldLedger(
        {
          entries: [expenseEntry("e1", "1000")],
          corrections: [replaceCorrection(sparseReplacementAllocations)],
        },
        ledgerContext(),
      ),
    ).not.toThrow();
    expect(
      foldLedger(
        {
          entries: [expenseEntry("e1", "1000")],
          corrections: [replaceCorrection(sparseReplacementAllocations)],
        },
        ledgerContext(),
      ).ok,
    ).toBe(false);

    const effectiveEntries = sparseArray(
      [
        {
          index: 0,
          value: {
            id: "e1",
            accountId: "acct-ngn",
            kind: "expense" as const,
            direction: "outflow" as const,
            amount: { currency: "NGN", minorUnits: "1000" },
            reversed: false,
            effectiveDate: "2025-01-10",
            description: "Entry",
            allocations: undefined,
            sourceEntry: expenseEntry("e1", "1000"),
          },
        },
      ],
      2,
    );
    expect(() =>
      validateEffectiveLedger({ entries: effectiveEntries }, ledgerContext()),
    ).not.toThrow();
    expect(
      validateEffectiveLedger({ entries: effectiveEntries }, ledgerContext()).ok,
    ).toBe(false);

    const sparseAccounts = sparseArray([{ index: 0, value: account }], 2);
    expect(() =>
      projectLedger({
        accounts: sparseAccounts,
        entries: [],
        throughDate: "2025-01-31",
      }),
    ).not.toThrow();
    expect(
      projectLedger({
        accounts: sparseAccounts,
        entries: [],
        throughDate: "2025-01-31",
      }).ok,
    ).toBe(false);

    expect(() =>
      projectLedger({
        accounts: [account],
        entries: sparseEntries,
        throughDate: "2025-01-31",
      }),
    ).not.toThrow();
    expect(
      projectLedger({
        accounts: [account],
        entries: sparseEntries,
        throughDate: "2025-01-31",
      }).ok,
    ).toBe(false);
  });

  it("hardens transfers, ingestion, planning, and legacy planner arrays", () => {
    expect(() =>
      foldTransfers(sparseArray([], 2) as never, [], [], [account]),
    ).not.toThrow();
    expect(
      foldTransfers(sparseArray([], 2) as never, [], [], [account]).ok,
    ).toBe(false);
    expect(() =>
      foldTransfers([], [], sparseArray([], 2) as LedgerEntry[], [account]),
    ).not.toThrow();
    expect(
      foldTransfers([], [], sparseArray([], 2) as LedgerEntry[], [account]).ok,
    ).toBe(false);
    expect(() =>
      foldTransfers([], sparseArray([], 2) as never, [], [account]),
    ).not.toThrow();
    expect(
      foldTransfers([], sparseArray([], 2) as never, [], [account]).ok,
    ).toBe(false);

    expect(() =>
      buildTransferLegEffectiveEntries(sparseArray([], 2) as never),
    ).not.toThrow();

    const sparseObservations = sparseArray(
      [{ index: 0, value: observation() }],
      2,
    );
    expect(() =>
      reconcileObservations({
        observations: sparseObservations,
        existingEntries: [],
        existingSourceDocuments: [],
        actorUserId: "u1",
        access: reconcileAccess(),
      }),
    ).not.toThrow();
    expect(
      reconcileObservations({
        observations: sparseObservations,
        existingEntries: [],
        existingSourceDocuments: [],
        actorUserId: "u1",
        access: reconcileAccess(),
      }).ok,
    ).toBe(false);

    expect(
      reconcileObservations({
        observations: [observation()],
        existingEntries: [],
        existingSourceDocuments: sparseArray([{ index: 0, value: sourceDocument() }], 2),
        actorUserId: "u1",
        access: reconcileAccess(),
      }).ok,
    ).toBe(false);

    const obligationWithSparseExtra = {
      ...obligation(),
      extra: sparseArray([], 2),
    };
    expect(() => validateRecurringObligation(obligationWithSparseExtra)).not.toThrow();
    expect(validateRecurringObligation(obligationWithSparseExtra).ok).toBe(false);

    const sparseBackup = {
      exportedAt: "2025-03-01T00:00:00Z",
      transactions: sparseArray([{ index: 0, value: legacyTx() }], 2),
      categories: sparseArray([], 2),
    };
    expect(() => planLegacyImport(sparseBackup, legacyRequest())).not.toThrow();
    expect(planLegacyImport(sparseBackup, legacyRequest()).state).toBe("invalid");

    expect(() =>
      planLegacyImport(
        { exportedAt: "2025-03-01T00:00:00Z", transactions: [legacyTx()], categories: [] },
        legacyRequest({
          existingEntries: sparseArray([], 2) as LedgerEntry[],
        }),
      ),
    ).not.toThrow();
    expect(
      planLegacyImport(
        { exportedAt: "2025-03-01T00:00:00Z", transactions: [legacyTx()], categories: [] },
        legacyRequest({
          existingEntries: sparseArray([], 2) as LedgerEntry[],
        }),
      ).state,
    ).toBe("invalid");

    const sparseTagsTx = legacyTx({
      tags: sparseArray([{ index: 0, value: "keep" }], 2),
    });
    expect(() =>
      planLegacyImport(
        {
          exportedAt: "2025-03-01T00:00:00Z",
          transactions: [sparseTagsTx],
          categories: [],
        },
        legacyRequest(),
      ),
    ).not.toThrow();
    expect(
      planLegacyImport(
        {
          exportedAt: "2025-03-01T00:00:00Z",
          transactions: [sparseTagsTx],
          categories: [],
        },
        legacyRequest(),
      ).state,
    ).toBe("invalid");

    const sparseAccess = {
      ...reconcileAccess(),
      accounts: sparseArray([{ index: 0, value: account }], 2),
    };
    expect(() =>
      planLegacyImport(
        { exportedAt: "2025-03-01T00:00:00Z", transactions: [legacyTx()], categories: [] },
        legacyRequest({ access: sparseAccess }),
      ),
    ).not.toThrow();
    expect(
      planLegacyImport(
        { exportedAt: "2025-03-01T00:00:00Z", transactions: [legacyTx()], categories: [] },
        legacyRequest({ access: sparseAccess }),
      ).state,
    ).toBe("invalid");
  });

  it("hardens decision snapshot and ingestion sparse arrays", () => {
    expect(() =>
      createDecisionContextSnapshot({
        ...snapshotInput(),
        accountBalances: sparseArray([], 2),
      }),
    ).not.toThrow();
    expect(
      createDecisionContextSnapshot({
        ...snapshotInput(),
        accountBalances: sparseArray([], 2),
      }).ok,
    ).toBe(false);

    expect(() =>
      createDecisionContextSnapshot({
        ...snapshotInput(),
        warnings: sparseArray([{ index: 0, value: "warn" }], 2),
      }),
    ).not.toThrow();
    expect(
      createDecisionContextSnapshot({
        ...snapshotInput(),
        warnings: sparseArray([{ index: 0, value: "warn" }], 2),
      }).ok,
    ).toBe(false);

    const observationWithSparseRaw = observation(
      { nested: sparseArray([{ index: 0, value: 1 }], 2) },
    );
    expect(() => validateIngestObservation(observationWithSparseRaw)).not.toThrow();
    expect(validateIngestObservation(observationWithSparseRaw).ok).toBe(false);
  });
});

describe("safe raw record cloning", () => {
  it("preserves own __proto__ keys in cloned raw records", () => {
    const raw = JSON.parse(
      '{"__proto__":{"kept":true},"memo":"spices"}',
    ) as Record<string, unknown>;
    const ledger = validateLedgerEntry(legacyEntry(raw));
    expect(ledger.ok).toBe(true);
    if (ledger.ok) {
      const cloned = ledger.value.provenance;
      if (cloned.kind === "legacy-backup") {
        const clonedRaw = cloned.rawRecord;
        expect(Object.prototype.hasOwnProperty.call(clonedRaw, "__proto__")).toBe(
          true,
        );
        expect(clonedRaw["__proto__"]).toEqual({ kept: true });
        expect(Object.getPrototypeOf(clonedRaw)).toBe(Object.prototype);
        expect(clonedRaw.kept).toBeUndefined();
      }
    }

    const ingest = validateIngestObservation(observation(raw));
    expect(ingest.ok).toBe(true);
    if (ingest.ok) {
      expect(
        Object.prototype.hasOwnProperty.call(ingest.value.rawRecord, "__proto__"),
      ).toBe(true);
      expect(ingest.value.rawRecord["__proto__"]).toEqual({ kept: true });
    }

    const planningInput = {
      ...obligation(),
      extra: raw,
    };
    const planningResult = validateRecurringObligation(planningInput);
    expect(planningResult.ok).toBe(true);
    if (planningResult.ok) {
      const extra = (planningResult.value as unknown as {
        extra: Record<string, unknown>;
      }).extra;
      expect(Object.prototype.hasOwnProperty.call(extra, "__proto__")).toBe(true);
      expect(extra["__proto__"]).toEqual({ kept: true });
    }

    const tx = JSON.parse(
      '{"__proto__":{"kept":true},"id":"legacy-tx-1","date":"2025-02-15","description":"Test","amount":5,"currency":"NGN","type":"debit","category":"Food","createdAt":"2025-02-15T12:00:00Z","updatedAt":"2025-02-15T12:00:00Z"}',
    ) as Record<string, unknown>;
    const planned = planLegacyImport(
      {
        exportedAt: "2025-03-01T00:00:00Z",
        transactions: [tx],
        categories: [],
      },
      legacyRequest(),
    );
    expect(planned.state).toBe("ready");
    if (planned.state === "ready") {
      const provenance = planned.plan?.entries[0].provenance;
      if (provenance?.kind === "legacy-backup") {
        expect(
          Object.prototype.hasOwnProperty.call(provenance.rawRecord, "__proto__"),
        ).toBe(true);
        expect(provenance.rawRecord["__proto__"]).toEqual({ kept: true });
      }
    }
  });

  it("rejects cyclic direct-JavaScript structures without throwing", () => {
    const cyclicRaw: Record<string, unknown> = { keep: true };
    cyclicRaw.self = cyclicRaw;
    expect(() => validateLedgerEntry(legacyEntry(cyclicRaw))).not.toThrow();
    const ledger = validateLedgerEntry(legacyEntry(cyclicRaw));
    expect(ledger.ok).toBe(false);
    if (!ledger.ok) {
      expect(ledger.issues.some((issue) => issue.code === "cyclic-structure")).toBe(
        true,
      );
    }

    expect(() => validateIngestObservation(observation(cyclicRaw))).not.toThrow();
    expect(validateIngestObservation(observation(cyclicRaw)).ok).toBe(false);

    const cyclicObligation: Record<string, unknown> = {
      ...obligation(),
    };
    cyclicObligation.self = cyclicObligation;
    expect(() => validateRecurringObligation(cyclicObligation)).not.toThrow();
    expect(validateRecurringObligation(cyclicObligation).ok).toBe(false);

    const cyclicTx: Record<string, unknown> = legacyTx();
    cyclicTx.self = cyclicTx;
    expect(() =>
      planLegacyImport(
        {
          exportedAt: "2025-03-01T00:00:00Z",
          transactions: [cyclicTx],
          categories: [],
        },
        legacyRequest(),
      ),
    ).not.toThrow();
    expect(
      planLegacyImport(
        {
          exportedAt: "2025-03-01T00:00:00Z",
          transactions: [cyclicTx],
          categories: [],
        },
        legacyRequest(),
      ).state,
    ).toBe("invalid");

    const cyclicContextExtra: Record<string, unknown> = {};
    cyclicContextExtra.self = cyclicContextExtra;
    expect(() =>
      createDecisionContextSnapshot({
        ...snapshotInput(),
        extra: cyclicContextExtra,
      }),
    ).not.toThrow();
    expect(
      createDecisionContextSnapshot({
        ...snapshotInput(),
        extra: cyclicContextExtra,
      }).ok,
    ).toBe(false);
  });
});
