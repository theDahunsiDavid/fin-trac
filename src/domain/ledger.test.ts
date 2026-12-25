import { describe, expect, it } from "vitest";
import {
  foldEntryCorrections,
  foldLedger,
  validateLedgerEntry,
  type EntryCorrection,
  type EntryReplacement,
  type LedgerEntry,
  type ReceiptAllocation,
} from "./ledger";
import type { Category, FinancialAccount } from "./ownership";

const recordedAt = "2025-01-10T10:00:00Z";

const accounts: FinancialAccount[] = [
  {
    id: "acct-ngn",
    ownerUserId: "u1",
    name: "GT Bank",
    kind: "bank",
    currency: "NGN",
    status: "active",
    createdAt: "2025-01-01T00:00:00Z",
  },
  {
    id: "acct-usd",
    ownerUserId: "u1",
    name: "USD Wallet",
    kind: "wallet",
    currency: "USD",
    status: "active",
    createdAt: "2025-01-01T00:00:00Z",
  },
];

const categories: Category[] = [
  { id: "cat-food", ownerUserId: "u1", name: "Food" },
  { id: "cat-transport", ownerUserId: "u1", name: "Transport" },
];

function context(overrides: { accounts?: FinancialAccount[] } = {}) {
  return { accounts: overrides.accounts ?? accounts, categories };
}

function expense(
  id: string,
  minorUnits: string,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return {
    id,
    accountId: "acct-ngn",
    kind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits },
    effectiveDate: "2025-01-10",
    description: "Groceries",
    categoryId: "cat-food",
    recordedAt,
    createdBy: "u1",
    provenance: { kind: "manual" },
    ...overrides,
  };
}

function income(
  id: string,
  minorUnits: string,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return expense(id, minorUnits, {
    kind: "income",
    direction: "inflow",
    description: "Salary",
    ...overrides,
  });
}

function refund(
  id: string,
  minorUnits: string,
  refundOfEntryId: string,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return expense(id, minorUnits, {
    kind: "refund",
    direction: "inflow",
    description: "Refund",
    refundOfEntryId,
    ...overrides,
  });
}

function allocation(
  id: string,
  entryId: string,
  categoryId: string,
  minorUnits: string,
): ReceiptAllocation {
  return {
    id,
    entryId,
    categoryId,
    amount: { currency: "NGN", minorUnits },
  };
}

function replaceCorrection(
  id: string,
  targetEntryId: string,
  replacement: Partial<EntryReplacement>,
  supersedes?: string,
): EntryCorrection {
  return {
    kind: "replace",
    id,
    targetEntryId,
    recordedAt,
    createdBy: "u1",
    ...(supersedes === undefined ? {} : { supersedes }),
    replacement: {
      amount: { currency: "NGN", minorUnits: "2000" },
      effectiveDate: "2025-01-11",
      description: "Corrected",
      ...replacement,
    },
  };
}

describe("ledger entry validation", () => {
  it("accepts valid entries", () => {
    const entry = expense("e1", "1000");
    expect(validateLedgerEntry(entry)).toEqual({ ok: true, value: entry });
    expect(validateLedgerEntry(income("e2", "5000")).ok).toBe(true);
    expect(validateLedgerEntry(refund("e3", "100", "e1")).ok).toBe(true);
  });

  it("enforces kind/direction rules and positive amounts", () => {
    expect(validateLedgerEntry(expense("e1", "1000", { direction: "inflow" })).ok).toBe(
      false,
    );
    expect(validateLedgerEntry(income("e1", "1000", { direction: "outflow" })).ok).toBe(
      false,
    );
    expect(
      validateLedgerEntry(
        expense("e1", "1000", { kind: "refund", direction: "inflow" }),
      ).ok,
    ).toBe(false);
    expect(validateLedgerEntry(expense("e1", "0")).ok).toBe(false);
    expect(validateLedgerEntry(expense("e1", "1000", { amount: { currency: "XYZ", minorUnits: "1000" } })).ok).toBe(
      false,
    );
    expect(validateLedgerEntry(expense("e1", "1000", { effectiveDate: "2025-02-29" })).ok).toBe(
      false,
    );
    expect(validateLedgerEntry(expense("e1", "1000", { recordedAt: "2025-01-10" })).ok).toBe(
      false,
    );
  });

  it("validates transfer leg entries and rejects tampering markers", () => {
    const source = expense("leg-s", "1000", {
      kind: "transfer",
      transferId: "t1",
      transferLeg: "source",
    });
    expect(validateLedgerEntry(source).ok).toBe(true);
    expect(
      validateLedgerEntry({ ...source, transferLeg: "destination" }).ok,
    ).toBe(false);
    expect(
      validateLedgerEntry({ ...expense("x", "10"), transferId: "t1" }).ok,
    ).toBe(false);
    expect(
      validateLedgerEntry({ ...expense("x", "10"), linkedTransferId: "t1" }).ok,
    ).toBe(true);
    expect(
      validateLedgerEntry(
        expense("x", "10", { kind: "income", direction: "inflow", linkedTransferId: "t1" }),
      ).ok,
    ).toBe(false);
  });

  it("validates provenance variants and preserves legacy raw records", () => {
    const rawRecord = {
      id: "legacy-1",
      amount: 12.5,
      unknownField: { keep: true },
    };
    const legacy = expense("e1", "1250", {
      provenance: {
        kind: "legacy-backup",
        sourceDocumentId: "doc-1",
        legacyTransactionId: "legacy-1",
        legacyCategoryName: "Food",
        legacyCategoryId: "legacy-cat",
        legacyType: "debit",
        legacyDate: "2025-01-01",
        legacyCreatedAt: "2025-01-01T00:00:00Z",
        legacyUpdatedAt: "2025-01-01T00:00:00Z",
        rawRecord,
      },
    });
    const result = validateLedgerEntry(legacy);
    expect(result.ok).toBe(true);
    if (result.ok && result.value.provenance.kind === "legacy-backup") {
      expect(result.value.provenance.rawRecord).toEqual(rawRecord);
    }
    expect(
      validateLedgerEntry({
        ...legacy,
        provenance: { ...legacy.provenance, rawRecord: null },
      }).ok,
    ).toBe(false);
    expect(
      validateLedgerEntry({
        ...expense("x", "10"),
        provenance: {
          kind: "import",
          sourceDocumentId: "doc",
          observationId: "obs",
          sourceRecordId: "rec",
          provider: "bank",
          externalTransactionId: "ext",
        },
      }).ok,
    ).toBe(true);
    expect(
      validateLedgerEntry({
        ...expense("x", "10"),
        provenance: { kind: "bogus" },
      }).ok,
    ).toBe(false);
  });

  it("rejects duplicate IDs, missing accounts, currency mismatches, and missing collections in ledger context", () => {
    const duplicate = foldLedger(
      { entries: [expense("e1", "100"), expense("e1", "200")] },
      context(),
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.issues[0].code).toBe("duplicate-entry-id");
    }

    const missingAccount = foldLedger(
      { entries: [expense("e1", "100", { accountId: "missing" })] },
      context(),
    );
    expect(missingAccount.ok).toBe(false);

    const wrongCurrency = foldLedger(
      {
        entries: [
          expense("e1", "100", {
            accountId: "acct-usd",
            amount: { currency: "NGN", minorUnits: "100" },
          }),
        ],
      },
      context(),
    );
    expect(wrongCurrency.ok).toBe(false);
    if (!wrongCurrency.ok) {
      expect(wrongCurrency.issues.some((issue) => issue.code === "currency-mismatch")).toBe(
        true,
      );
    }

    const missingCategory = foldLedger(
      { entries: [expense("e1", "100", { categoryId: "missing" })] },
      context(),
    );
    expect(missingCategory.ok).toBe(false);
  });
});

describe("receipt allocations", () => {
  it("accepts exact splits and rejects one-minor-unit mismatches", () => {
    const entry = expense("e1", "1000");
    const exact = foldLedger(
      {
        entries: [entry],
        allocations: [
          allocation("a1", "e1", "cat-food", "600"),
          allocation("a2", "e1", "cat-transport", "400"),
        ],
      },
      context(),
    );
    expect(exact.ok).toBe(true);
    if (exact.ok) expect(exact.value.allocations).toHaveLength(2);

    const short = foldLedger(
      {
        entries: [entry],
        allocations: [
          allocation("a1", "e1", "cat-food", "600"),
          allocation("a2", "e1", "cat-transport", "399"),
        ],
      },
      context(),
    );
    expect(short.ok).toBe(false);
    if (!short.ok) {
      expect(short.issues.some((issue) => issue.code === "allocation-sum-mismatch")).toBe(
        true,
      );
    }

    const over = foldLedger(
      {
        entries: [entry],
        allocations: [
          allocation("a1", "e1", "cat-food", "600"),
          allocation("a2", "e1", "cat-transport", "401"),
        ],
      },
      context(),
    );
    expect(over.ok).toBe(false);
  });

  it("validates allocation targets, currencies, and unique IDs", () => {
    const target = expense("e1", "1000");
    const good = allocation("a1", "e1", "cat-food", "1000");

    const duplicateIds = foldLedger(
      {
        entries: [target],
        allocations: [
          allocation("dup-id", "e1", "cat-food", "500"),
          allocation("dup-id", "e1", "cat-transport", "500"),
        ],
      },
      context(),
    );
    expect(duplicateIds.ok).toBe(false);
    if (!duplicateIds.ok) {
      const codes = duplicateIds.issues.map((issue) => issue.code);
      expect(codes).toContain("duplicate-allocation-id");
      expect(codes).not.toContain("allocation-sum-mismatch");
    }

    expect(
      foldLedger(
        {
          entries: [target],
          allocations: [
            { ...good, amount: { currency: "USD", minorUnits: "1000" } },
          ],
        },
        context(),
      ).ok,
    ).toBe(false);

    const incomeEntry = income("i1", "500");
    expect(
      foldLedger(
        {
          entries: [incomeEntry],
          allocations: [allocation("a1", "i1", "cat-food", "500")],
        },
        context(),
      ).ok,
    ).toBe(false);

    expect(
      foldLedger(
        {
          entries: [target],
          allocations: [allocation("a1", "missing", "cat-food", "1000")],
        },
        context(),
      ).ok,
    ).toBe(false);
  });

  it("validates allocation category IDs against supplied category context", () => {
    const target = expense("e1", "1000");
    const missingCategory = foldLedger(
      {
        entries: [target],
        allocations: [allocation("a1", "e1", "cat-missing", "1000")],
      },
      context(),
    );
    expect(missingCategory.ok).toBe(false);
    if (!missingCategory.ok) {
      expect(
        missingCategory.issues.some((issue) => issue.code === "missing-category"),
      ).toBe(true);
    }
  });

  it("folds a reversed split entry to zero with no effective allocations", () => {
    const target = expense("e1", "1000");
    const result = foldLedger(
      {
        entries: [target],
        allocations: [
          allocation("a1", "e1", "cat-food", "600"),
          allocation("a2", "e1", "cat-transport", "400"),
        ],
        corrections: [
          {
            kind: "reverse",
            id: "c1",
            targetEntryId: "e1",
            recordedAt,
            createdBy: "u1",
          },
        ],
      },
      context(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entries[0]).toMatchObject({
      id: "e1",
      reversed: true,
      amount: { currency: "NGN", minorUnits: "0" },
    });
    expect(result.value.allocations).toEqual([]);
  });

  it("allows split refunds that sum exactly", () => {
    const original = expense("e1", "1000");
    const refundEntry = refund("r1", "400", "e1");
    const result = foldLedger(
      {
        entries: [original, refundEntry],
        allocations: [
          allocation("a1", "r1", "cat-food", "400"),
        ],
      },
      context(),
    );
    expect(result.ok).toBe(true);
  });
});

describe("entry corrections", () => {
  it("replaces amount, date, category, payee, and tags while preserving original records", () => {
    const original = expense("e1", "1000", { payeeId: undefined });
    const originalSnapshot = structuredClone(original);
    const correction = replaceCorrection("c1", "e1", {
      amount: { currency: "NGN", minorUnits: "2500" },
      effectiveDate: "2025-02-01",
      description: "Corrected groceries",
      categoryId: "cat-transport",
      payeeId: "payee-1",
      tags: ["fixed"],
    });
    const result = foldLedger(
      { entries: [original], corrections: [correction] },
      context(),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.entries[0]).toMatchObject({
        id: "e1",
        amount: { currency: "NGN", minorUnits: "2500" },
        effectiveDate: "2025-02-01",
        description: "Corrected groceries",
        categoryId: "cat-transport",
        payeeId: "payee-1",
        tags: ["fixed"],
        reversed: false,
      });
    }
    expect(original).toEqual(originalSnapshot);
  });

  it("clears omitted optional fields on full replacement", () => {
    const original = expense("e1", "1000", {
      categoryId: "cat-food",
      payeeId: "payee-1",
      tags: ["before"],
      occurredAt: "2025-01-10T10:00:00Z",
      postingDate: "2025-01-11",
      timezone: "Africa/Lagos",
    });
    const correction: EntryCorrection = {
      kind: "replace",
      id: "c1",
      targetEntryId: "e1",
      recordedAt,
      createdBy: "u1",
      replacement: {
        amount: { currency: "NGN", minorUnits: "1500" },
        effectiveDate: "2025-01-12",
        description: "Cleared optionals",
      },
    };
    const result = foldLedger(
      { entries: [original], corrections: [correction] },
      context(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const effective = result.value.entries[0];
    expect(effective).toMatchObject({
      id: "e1",
      amount: { currency: "NGN", minorUnits: "1500" },
      effectiveDate: "2025-01-12",
      description: "Cleared optionals",
    });
    expect(effective).not.toHaveProperty("categoryId");
    expect(effective).not.toHaveProperty("payeeId");
    expect(effective).not.toHaveProperty("tags");
    expect(effective).not.toHaveProperty("occurredAt");
    expect(effective).not.toHaveProperty("postingDate");
    expect(effective).not.toHaveProperty("timezone");
    expect(original.categoryId).toBe("cat-food");
  });

  it("replaces allocation sets completely or clears them when omitted", () => {
    const original = expense("e1", "1000");
    const originalAllocations = [
      allocation("a1", "e1", "cat-food", "600"),
      allocation("a2", "e1", "cat-transport", "400"),
    ];
    const replaced = foldLedger(
      {
        entries: [original],
        corrections: [
          replaceCorrection("c1", "e1", {
            amount: { currency: "NGN", minorUnits: "1200" },
            allocations: [
              allocation("a3", "e1", "cat-food", "1200"),
            ],
          }),
        ],
        allocations: originalAllocations,
      },
      context(),
    );
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      expect(replaced.value.allocations.map((item) => item.id)).toEqual(["a3"]);
    }

    const mismatch = foldLedger(
      {
        entries: [original],
        corrections: [
          replaceCorrection("c1", "e1", {
            amount: { currency: "NGN", minorUnits: "1200" },
            allocations: [allocation("a3", "e1", "cat-food", "1000")],
          }),
        ],
        allocations: originalAllocations,
      },
      context(),
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(
        mismatch.issues.some((issue) => issue.code === "allocation-sum-mismatch"),
      ).toBe(true);
    }

    const unsplit = foldLedger(
      {
        entries: [original],
        corrections: [
          replaceCorrection("c1", "e1", {
            amount: { currency: "NGN", minorUnits: "1200" },
          }),
        ],
        allocations: originalAllocations,
      },
      context(),
    );
    expect(unsplit.ok).toBe(true);
    if (unsplit.ok) expect(unsplit.value.allocations).toEqual([]);
  });

  it("reverses entries to zero consumption without deleting the original", () => {
    const original = expense("e1", "1000");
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
            reason: "mistake",
          },
        ],
      },
      context(),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.entries).toHaveLength(1);
      expect(result.value.entries[0]).toMatchObject({
        id: "e1",
        reversed: true,
        amount: { currency: "NGN", minorUnits: "0" },
      });
    }
  });

  it("folds supersession chains deterministically regardless of input order", () => {
    const original = expense("e1", "1000");
    const c1 = replaceCorrection("c1", "e1", {
      amount: { currency: "NGN", minorUnits: "2000" },
    });
    const c2 = replaceCorrection(
      "c2",
      "e1",
      { amount: { currency: "NGN", minorUnits: "3000" } },
      "c1",
    );
    const c3: EntryCorrection = {
      kind: "reverse",
      id: "c3",
      targetEntryId: "e1",
      supersedes: "c2",
      recordedAt,
      createdBy: "u1",
    };

    const forward = foldEntryCorrections([original], [c1, c2, c3]);
    const reversedOrder = foldEntryCorrections([original], [c3, c1, c2]);
    expect(forward.ok).toBe(true);
    expect(reversedOrder.ok).toBe(true);
    if (forward.ok && reversedOrder.ok) {
      expect(forward.value).toEqual(reversedOrder.value);
      expect(forward.value[0].reversed).toBe(true);
      expect(forward.value[0].amount.minorUnits).toBe("0");
    }

    const replaceByC2 = foldCertified([original], [c1, c2]);
    expect(replaceByC2.amount.minorUnits).toBe("3000");
  });

  it("reports conflicting heads, cycles, missing supersedes, and mismatched supersedes", () => {
    const e1 = expense("e1", "1000");
    const e2 = expense("e2", "500");

    const conflicting = foldEntryCorrections(
      [e1],
      [
        replaceCorrection("c1", "e1", { amount: { currency: "NGN", minorUnits: "2000" } }),
        replaceCorrection("c2", "e1", { amount: { currency: "NGN", minorUnits: "3000" } }),
      ],
    );
    expect(conflicting.ok).toBe(false);
    if (!conflicting.ok) {
      expect(conflicting.issues[0].code).toBe("conflicting-corrections");
    }

    const cycle = foldEntryCorrections(
      [e1],
      [
        replaceCorrection("c1", "e1", {}, "c2"),
        replaceCorrection("c2", "e1", {}, "c1"),
      ],
    );
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) expect(cycle.issues[0].code).toBe("correction-cycle");

    const missingSuperseded = foldEntryCorrections(
      [e1],
      [replaceCorrection("c1", "e1", {}, "missing")],
    );
    expect(missingSuperseded.ok).toBe(false);

    const wrongTarget = foldEntryCorrections(
      [e1, e2],
      [
        replaceCorrection("c1", "e1", {}),
        replaceCorrection("c2", "e2", {}, "c1"),
      ],
    );
    expect(wrongTarget.ok).toBe(false);
    if (!wrongTarget.ok) {
      expect(wrongTarget.issues[0].code).toBe("correction-target-mismatch");
    }

    const missingTarget = foldEntryCorrections(
      [e1],
      [replaceCorrection("c1", "missing", {})],
    );
    expect(missingTarget.ok).toBe(false);
  });

  it("rejects corrections targeting transfer legs", () => {
    const leg = expense("leg-s", "1000", {
      kind: "transfer",
      transferId: "t1",
      transferLeg: "source",
    });
    const result = foldEntryCorrections(
      [leg],
      [replaceCorrection("c1", "leg-s", {})],
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0].code).toBe("transfer-group-correction-required");
    }
  });

  it("rejects currency changes and invalid replacement payloads", () => {
    const original = expense("e1", "1000");
    const currencyChange = foldEntryCorrections(
      [original],
      [
        replaceCorrection("c1", "e1", {
          amount: { currency: "USD", minorUnits: "2000" },
        }),
      ],
    );
    expect(currencyChange.ok).toBe(false);
    const zero = foldEntryCorrections(
      [original],
      [
        replaceCorrection("c1", "e1", {
          amount: { currency: "NGN", minorUnits: "0" },
        }),
      ],
    );
    expect(zero.ok).toBe(false);
  });
});

function foldCertified(
  entries: LedgerEntry[],
  corrections: EntryCorrection[],
): { amount: { currency: string; minorUnits: string } } {
  const result = foldEntryCorrections(entries, corrections);
  if (!result.ok) throw new Error("expected successful fold");
  return result.value[0];
}

describe("refund rules", () => {
  it("caps total refunds against an expense independently of order", () => {
    const original = expense("e1", "1000");
    const r1 = refund("r1", "600", "e1");
    const r2 = refund("r2", "500", "e1");

    const firstOrder = foldLedger({ entries: [original, r1, r2] }, context());
    const secondOrder = foldLedger({ entries: [r2, original, r1] }, context());
    expect(firstOrder.ok).toBe(false);
    expect(secondOrder.ok).toBe(false);
    if (!firstOrder.ok) {
      expect(firstOrder.issues.some((issue) => issue.code === "refund-cap-exceeded")).toBe(
        true,
      );
    }

    const exact = foldLedger(
      { entries: [original, refund("r1", "600", "e1"), refund("r2", "400", "e1")] },
      context(),
    );
    expect(exact.ok).toBe(true);
  });

  it("enforces refund account/currency matching and blocks refund chains", () => {
    const original = expense("e1", "1000");
    expect(
      foldLedger(
        { entries: [original, refund("r1", "100", "e1", { accountId: "acct-usd" })] },
        context(),
      ).ok,
    ).toBe(false);

    const usdExpense = expense("usd-1", "1000", {
      accountId: "acct-usd",
      amount: { currency: "USD", minorUnits: "1000" },
    });
    expect(
      foldLedger(
        { entries: [original, usdExpense, refund("r1", "100", "e1")] },
        context(),
      ).ok,
    ).toBe(true);

    const refundOfRefund = refund("r2", "100", "r1");
    expect(
      foldLedger(
        { entries: [original, refund("r1", "100", "e1"), refundOfRefund] },
        context(),
      ).ok,
    ).toBe(false);
  });

  it("uses corrected original amounts for the refund cap and blocks refunds on reversed originals", () => {
    const original = expense("e1", "1000");
    const correction = replaceCorrection("c1", "e1", {
      amount: { currency: "NGN", minorUnits: "1200" },
    });
    const allowed = foldLedger(
      {
        entries: [original, refund("r1", "600", "e1"), refund("r2", "600", "e1")],
        corrections: [correction],
      },
      context(),
    );
    expect(allowed.ok).toBe(true);

    const reversedOriginal = foldLedger(
      {
        entries: [original, refund("r1", "100", "e1")],
        corrections: [
          {
            kind: "reverse",
            id: "c1",
            targetEntryId: "e1",
            recordedAt,
            createdBy: "u1",
          },
        ],
      },
      context(),
    );
    expect(reversedOriginal.ok).toBe(false);
    if (!reversedOriginal.ok) {
      expect(
        reversedOriginal.issues.some((issue) => issue.code === "refund-cap-exceeded"),
      ).toBe(true);
    }
  });

  it("allows a refund entry itself to be corrected or reversed", () => {
    const original = expense("e1", "1000");
    const r1 = refund("r1", "400", "e1");
    const corrected = foldLedger(
      {
        entries: [original, r1],
        corrections: [replaceCorrection("c1", "r1", { amount: { currency: "NGN", minorUnits: "600" } })],
      },
      context(),
    );
    expect(corrected.ok).toBe(true);
    if (corrected.ok) {
      const effectiveRefund = corrected.value.entries.find((e) => e.id === "r1");
      expect(effectiveRefund?.amount.minorUnits).toBe("600");
    }

    const reversed = foldLedger(
      {
        entries: [original, r1],
        corrections: [
          {
            kind: "reverse",
            id: "c1",
            targetEntryId: "r1",
            recordedAt,
            createdBy: "u1",
          },
        ],
      },
      context(),
    );
    expect(reversed.ok).toBe(true);
  });
});


describe("folded ledger immutability", () => {
  it("does not alias caller-owned entries or allocations after folding", () => {
    const original = expense("e1", "1000", {
      categoryId: "cat-food",
      tags: ["original"],
    });
    const originalSnapshot = structuredClone(original);
    const alloc = allocation("a1", "e1", "cat-food", "1000");
    const result = foldLedger(
      { entries: [original], allocations: [alloc] },
      context(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    original.tags?.push("mutated");
    (original.amount as { minorUnits: string }).minorUnits = "9999";
    (alloc.amount as { minorUnits: string }).minorUnits = "1";

    const effective = result.value.entries[0];
    expect(effective.amount.minorUnits).toBe("1000");
    expect(effective.tags).toEqual(["original"]);
    expect(effective.sourceEntry.amount.minorUnits).toBe("1000");
    expect(effective.sourceEntry.tags).toEqual(["original"]);
    expect(result.value.allocations[0].amount.minorUnits).toBe("1000");

    (result.value.allocations[0].amount as { minorUnits: string }).minorUnits =
      "8888";
    expect(alloc.amount.minorUnits).toBe("1");
    expect(originalSnapshot.amount.minorUnits).toBe("1000");
  });

  it("isolates refund currency mismatches without account mismatches", () => {
    const original = expense("e1", "1000");
    const usdRefund = refund("r1", "100", "e1", {
      amount: { currency: "USD", minorUnits: "100" },
    });
    const result = foldLedger({ entries: [original, usdRefund] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const codes = result.issues.map((issue) => issue.code);
      expect(codes).toContain("refund-currency-mismatch");
      expect(codes).not.toContain("refund-account-mismatch");
    }
  });
});
