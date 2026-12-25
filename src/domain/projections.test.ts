import { describe, expect, it } from "vitest";
import { projectLedger, type ProjectionInput } from "./projections";
import { foldLedger, type EntryCorrection, type LedgerEntry, type ReceiptAllocation } from "./ledger";
import { createTransfer, validateTransfer, type TransferCorrection } from "./transfers";
import type { Category, FinancialAccount } from "./ownership";
import type { ExchangeRate } from "./money";

const createdAt = "2025-01-01T00:00:00Z";

const accounts: FinancialAccount[] = [
  {
    id: "acct-a",
    ownerUserId: "u1",
    name: "GT Bank",
    kind: "bank",
    currency: "NGN",
    openingBalance: { direction: "inflow", amount: { currency: "NGN", minorUnits: "100000" } },
    status: "active",
    createdAt,
  },
  {
    id: "acct-b",
    ownerUserId: "u1",
    name: "OPay",
    kind: "wallet",
    currency: "NGN",
    status: "active",
    createdAt,
  },
  {
    id: "acct-c",
    ownerUserId: "u1",
    name: "Credit Card",
    kind: "credit",
    currency: "NGN",
    openingBalance: { direction: "outflow", amount: { currency: "NGN", minorUnits: "20000" } },
    status: "active",
    createdAt,
  },
  {
    id: "acct-usd",
    ownerUserId: "u1",
    name: "USD Wallet",
    kind: "wallet",
    currency: "USD",
    openingBalance: { direction: "inflow", amount: { currency: "USD", minorUnits: "10000" } },
    status: "active",
    createdAt,
  },
];

const categories: Category[] = [
  { id: "cat-food", ownerUserId: "u1", name: "Food" },
  { id: "cat-transport", ownerUserId: "u1", name: "Transport" },
];

const usdToNgn: ExchangeRate = {
  baseCurrency: "USD",
  quoteCurrency: "NGN",
  rate: "150.0",
  asOfDate: "2025-01-10",
  source: "test",
  fetchedAt: "2025-01-10T00:00:00Z",
};

function entry(
  id: string,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return {
    id,
    accountId: "acct-a",
    kind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits: "1000" },
    effectiveDate: "2025-01-10",
    description: "Entry",
    recordedAt: "2025-01-10T10:00:00Z",
    createdBy: "u1",
    provenance: { kind: "manual" },
    ...overrides,
  };
}

function incomeEntry(
  id: string,
  minorUnits: string,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return entry(id, {
    kind: "income",
    direction: "inflow",
    amount: { currency: "NGN", minorUnits },
    description: "Income",
    ...overrides,
  });
}

function refundEntry(
  id: string,
  minorUnits: string,
  refundOfEntryId: string,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return entry(id, {
    kind: "refund",
    direction: "inflow",
    amount: { currency: "NGN", minorUnits },
    description: "Refund",
    refundOfEntryId,
    ...overrides,
  });
}

function createdSameCurrencyTransfer(
  id: string,
  sourceMinorUnits: string,
  destinationMinorUnits: string,
  effectiveDate = "2025-01-10",
): { entries: LedgerEntry[]; transfer: import("./transfers").Transfer } {
  const created = createTransfer(
    {
      id,
      sourceEntryId: `${id}-src`,
      destinationEntryId: `${id}-dest`,
      fromAccountId: "acct-a",
      toAccountId: "acct-b",
      sourceAmount: { currency: "NGN", minorUnits: sourceMinorUnits },
      destinationAmount: { currency: "NGN", minorUnits: destinationMinorUnits },
      effectiveDate,
      description: "Transfer",
      createdBy: "u1",
      recordedAt: "2025-01-10T10:00:00Z",
    },
    accounts,
  );
  if (!created.ok) throw new Error("test transfer setup failed");
  return { entries: [...created.value.entries], transfer: created.value.transfer };
}

function baseInput(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    accounts,
    entries: [],
    throughDate: "2025-01-31",
    categories,
    ...overrides,
  };
}

describe("ledger projections", () => {
  it("computes account balances, net worth by currency, and income/expense through a date", () => {
    const result = projectLedger(
      baseInput({
        entries: [
          incomeEntry("i1", "50000", { effectiveDate: "2025-01-05" }),
          entry("e1", { amount: { currency: "NGN", minorUnits: "30000" }, categoryId: "cat-food" }),
          entry("future", {
            effectiveDate: "2025-02-01",
            amount: { currency: "NGN", minorUnits: "99999" },
          }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      throughDate: "2025-01-31",
      accounts: [
        {
          accountId: "acct-a",
          accountClass: "asset",
          currency: "NGN",
          openingSignedMinorUnits: "100000",
          activitySignedMinorUnits: "20000",
          balanceSignedMinorUnits: "120000",
        },
        {
          accountId: "acct-b",
          accountClass: "asset",
          currency: "NGN",
          openingSignedMinorUnits: "0",
          activitySignedMinorUnits: "0",
          balanceSignedMinorUnits: "0",
        },
        {
          accountId: "acct-c",
          accountClass: "liability",
          currency: "NGN",
          openingSignedMinorUnits: "-20000",
          activitySignedMinorUnits: "0",
          balanceSignedMinorUnits: "-20000",
        },
        {
          accountId: "acct-usd",
          accountClass: "asset",
          currency: "USD",
          openingSignedMinorUnits: "10000",
          activitySignedMinorUnits: "0",
          balanceSignedMinorUnits: "10000",
        },
      ],
      netWorthByCurrency: [
        {
          currency: "NGN",
          assetSignedMinorUnits: "120000",
          liabilitySignedMinorUnits: "-20000",
          netSignedMinorUnits: "100000",
        },
        {
          currency: "USD",
          assetSignedMinorUnits: "10000",
          liabilitySignedMinorUnits: "0",
          netSignedMinorUnits: "10000",
        },
      ],
      incomeExpenseByCurrency: [
        {
          currency: "NGN",
          incomeSignedMinorUnits: "50000",
          netExpenseSignedMinorUnits: "30000",
          netSignedMinorUnits: "20000",
        },
        {
          currency: "USD",
          incomeSignedMinorUnits: "0",
          netExpenseSignedMinorUnits: "0",
          netSignedMinorUnits: "0",
        },
      ],
    });
    expect(result.value.accounts.map((account) => account.accountId)).toEqual([
      "acct-a",
      "acct-b",
      "acct-c",
      "acct-usd",
    ]);
  });

  it("keeps same-currency transfers net-worth neutral and excludes them from income/expense", () => {
    const { entries } = createdSameCurrencyTransfer("t1", "30000", "30000");
    const result = projectLedger(baseInput({ entries, transfers: [] }));
    // Transfer entries without the transfer group must be rejected.
    expect(result.ok).toBe(false);

    const validCreated = createTransfer(
      {
        id: "t1",
        sourceEntryId: "t1-src",
        destinationEntryId: "t1-dest",
        fromAccountId: "acct-a",
        toAccountId: "acct-b",
        sourceAmount: { currency: "NGN", minorUnits: "30000" },
        destinationAmount: { currency: "NGN", minorUnits: "30000" },
        effectiveDate: "2025-01-10",
        description: "Transfer",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    if (!validCreated.ok) throw new Error("setup failed");
    const projected = projectLedger(
      baseInput({
        entries: [...validCreated.value.entries],
        transfers: [validCreated.value.transfer],
      }),
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.value.accounts[0]).toMatchObject({
      accountId: "acct-a",
      balanceSignedMinorUnits: "70000",
    });
    expect(projected.value.accounts[1]).toMatchObject({
      accountId: "acct-b",
      balanceSignedMinorUnits: "30000",
    });
    expect(projected.value.netWorthByCurrency[0]).toEqual({
      currency: "NGN",
      assetSignedMinorUnits: "100000",
      liabilitySignedMinorUnits: "-20000",
      netSignedMinorUnits: "80000",
    });
    expect(projected.value.incomeExpenseByCurrency).toEqual([
      {
        currency: "NGN",
        incomeSignedMinorUnits: "0",
        netExpenseSignedMinorUnits: "0",
        netSignedMinorUnits: "0",
      },
      {
        currency: "USD",
        incomeSignedMinorUnits: "0",
        netExpenseSignedMinorUnits: "0",
        netSignedMinorUnits: "0",
      },
    ]);
  });

  it("treats a linked fee as a separate expense that changes net worth only by the fee", () => {
    const created = createTransfer(
      {
        id: "t1",
        sourceEntryId: "t1-src",
        destinationEntryId: "t1-dest",
        fromAccountId: "acct-a",
        toAccountId: "acct-b",
        sourceAmount: { currency: "NGN", minorUnits: "30000" },
        destinationAmount: { currency: "NGN", minorUnits: "30000" },
        effectiveDate: "2025-01-10",
        description: "Transfer",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    if (!created.ok) throw new Error("setup failed");
    const fee = entry("fee-1", {
      amount: { currency: "NGN", minorUnits: "500" },
      linkedTransferId: "t1",
      description: "Transfer fee",
    });
    const projected = projectLedger(
      baseInput({
        entries: [...created.value.entries, fee],
        transfers: [created.value.transfer],
      }),
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.value.accounts[0]).toMatchObject({
      accountId: "acct-a",
      balanceSignedMinorUnits: "69500",
    });
    expect(projected.value.accounts[1]).toMatchObject({
      accountId: "acct-b",
      balanceSignedMinorUnits: "30000",
    });
    expect(projected.value.netWorthByCurrency[0]).toEqual({
      currency: "NGN",
      assetSignedMinorUnits: "99500",
      liabilitySignedMinorUnits: "-20000",
      netSignedMinorUnits: "79500",
    });
    expect(projected.value.incomeExpenseByCurrency[0]).toEqual({
      currency: "NGN",
      incomeSignedMinorUnits: "0",
      netExpenseSignedMinorUnits: "500",
      netSignedMinorUnits: "-500",
    });

    const missingLinked = projectLedger(
      baseInput({ entries: [fee], transfers: [] }),
    );
    expect(missingLinked.ok).toBe(false);
    if (!missingLinked.ok) {
      expect(
        missingLinked.issues.some((issue) => issue.code === "missing-linked-transfer"),
      ).toBe(true);
    }
  });

  it("preserves cross-currency actual settlement without converting totals", () => {
    const created = createTransfer(
      {
        id: "t-cross",
        sourceEntryId: "t-cross-src",
        destinationEntryId: "t-cross-dest",
        fromAccountId: "acct-usd",
        toAccountId: "acct-a",
        sourceAmount: { currency: "USD", minorUnits: "10000" },
        destinationAmount: { currency: "NGN", minorUnits: "145000" },
        exchangeRate: usdToNgn,
        rounding: "half-up",
        effectiveDate: "2025-01-10",
        description: "Fund NGN account",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    if (!created.ok) throw new Error("setup failed");
    const projected = projectLedger(
      baseInput({
        entries: [...created.value.entries],
        transfers: [created.value.transfer],
      }),
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.value.accounts[0]).toMatchObject({
      accountId: "acct-a",
      currency: "NGN",
      balanceSignedMinorUnits: "245000",
    });
    expect(projected.value.accounts[3]).toMatchObject({
      accountId: "acct-usd",
      currency: "USD",
      balanceSignedMinorUnits: "0",
    });
    expect(projected.value.netWorthByCurrency).toEqual([
      {
        currency: "NGN",
        assetSignedMinorUnits: "245000",
        liabilitySignedMinorUnits: "-20000",
        netSignedMinorUnits: "225000",
      },
      {
        currency: "USD",
        assetSignedMinorUnits: "0",
        liabilitySignedMinorUnits: "0",
        netSignedMinorUnits: "0",
      },
    ]);
    expect(projected.value.incomeExpenseByCurrency).toEqual([
      {
        currency: "NGN",
        incomeSignedMinorUnits: "0",
        netExpenseSignedMinorUnits: "0",
        netSignedMinorUnits: "0",
      },
      {
        currency: "USD",
        incomeSignedMinorUnits: "0",
        netExpenseSignedMinorUnits: "0",
        netSignedMinorUnits: "0",
      },
    ]);
  });

  it("applies transfer-group replacement and reversal to both legs", () => {
    const created = createTransfer(
      {
        id: "t1",
        sourceEntryId: "t1-src",
        destinationEntryId: "t1-dest",
        fromAccountId: "acct-a",
        toAccountId: "acct-b",
        sourceAmount: { currency: "NGN", minorUnits: "30000" },
        destinationAmount: { currency: "NGN", minorUnits: "30000" },
        effectiveDate: "2025-01-10",
        description: "Transfer",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    if (!created.ok) throw new Error("setup failed");
    const replace: TransferCorrection = {
      kind: "replace",
      id: "tc1",
      transferId: "t1",
      recordedAt: createdAt,
      createdBy: "u1",
      replacement: {
        sourceAmount: { currency: "NGN", minorUnits: "20000" },
        destinationAmount: { currency: "NGN", minorUnits: "20000" },
        effectiveDate: "2025-01-11",
        description: "Corrected transfer",
      },
    };
    const replaced = projectLedger(
      baseInput({
        entries: [...created.value.entries],
        transfers: [created.value.transfer],
        transferCorrections: [replace],
      }),
    );
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      expect(replaced.value.accounts[0].balanceSignedMinorUnits).toBe("80000");
      expect(replaced.value.accounts[1].balanceSignedMinorUnits).toBe("20000");
    }

    const reversed = projectLedger(
      baseInput({
        entries: [...created.value.entries],
        transfers: [created.value.transfer],
        transferCorrections: [
          {
            kind: "reverse",
            id: "tc2",
            transferId: "t1",
            supersedes: "tc1",
            recordedAt: createdAt,
            createdBy: "u1",
          },
        ],
      }),
    );
    // A reverse superseding a missing replacement should fail.
    expect(reversed.ok).toBe(false);

    const reversedHead = projectLedger(
      baseInput({
        entries: [...created.value.entries],
        transfers: [created.value.transfer],
        transferCorrections: [
          replace,
          {
            kind: "reverse",
            id: "tc2",
            transferId: "t1",
            supersedes: "tc1",
            recordedAt: createdAt,
            createdBy: "u1",
          },
        ],
      }),
    );
    expect(reversedHead.ok).toBe(true);
    if (reversedHead.ok) {
      expect(reversedHead.value.accounts[0].balanceSignedMinorUnits).toBe("100000");
      expect(reversedHead.value.accounts[1].balanceSignedMinorUnits).toBe("0");
    }
  });

  it("folds splits and refunds and excludes reversed records", () => {
    const original = entry("e1", {
      amount: { currency: "NGN", minorUnits: "1000" },
      categoryId: "cat-food",
    });
    const allocations: ReceiptAllocation[] = [
      {
        id: "a1",
        entryId: "e1",
        categoryId: "cat-food",
        amount: { currency: "NGN", minorUnits: "600" },
      },
      {
        id: "a2",
        entryId: "e1",
        categoryId: "cat-transport",
        amount: { currency: "NGN", minorUnits: "400" },
      },
    ];
    const refund = refundEntry("r1", "200", "e1");
    const reversedEntry = entry("e2", {
      amount: { currency: "NGN", minorUnits: "900" },
    });
    const corrections: EntryCorrection[] = [
      {
        kind: "reverse",
        id: "c1",
        targetEntryId: "e2",
        recordedAt: createdAt,
        createdBy: "u1",
      },
    ];
    const projected = projectLedger(
      baseInput({ entries: [original, refund, reversedEntry], allocations, corrections }),
    );
    expect(projected.ok).toBe(true);
    if (!projected.ok) return;
    expect(projected.value.accounts[0]).toMatchObject({
      accountId: "acct-a",
      openingSignedMinorUnits: "100000",
      activitySignedMinorUnits: "-800",
      balanceSignedMinorUnits: "99200",
    });
    expect(projected.value.incomeExpenseByCurrency[0]).toEqual({
      currency: "NGN",
      incomeSignedMinorUnits: "0",
      netExpenseSignedMinorUnits: "800",
      netSignedMinorUnits: "-800",
    });
  });

  it("rejects invalid data without producing partial projections", () => {
    const original = entry("e1", {
      amount: { currency: "NGN", minorUnits: "1000" },
    });
    const badAllocation = projectLedger(
      baseInput({
        entries: [original],
        allocations: [
          {
            id: "a1",
            entryId: "e1",
            categoryId: "cat-food",
            amount: { currency: "NGN", minorUnits: "999" },
          },
        ],
      }),
    );
    expect(badAllocation.ok).toBe(false);
    if (!badAllocation.ok) {
      expect(
        badAllocation.issues.some((issue) => issue.code === "allocation-sum-mismatch"),
      ).toBe(true);
    }

    const legCorrected = projectLedger(
      baseInput({
        entries: createdSameCurrencyTransfer("t1", "30000", "30000").entries,
        corrections: [
          {
            kind: "reverse",
            id: "c1",
            targetEntryId: "t1-src",
            recordedAt: createdAt,
            createdBy: "u1",
          },
        ],
      }),
    );
    expect(legCorrected.ok).toBe(false);
    if (!legCorrected.ok) {
      expect(
        legCorrected.issues.some(
          (issue) => issue.code === "transfer-group-correction-required",
        ),
      ).toBe(true);
    }

    const orphanTransfer = projectLedger(
      baseInput({
        entries: [entry("orphan", { kind: "transfer", transferId: "unknown", transferLeg: "source" })],
      }),
    );
    expect(orphanTransfer.ok).toBe(false);

    const badThroughDate = projectLedger(
      baseInput({ throughDate: "2025-02-30" }),
    );
    expect(badThroughDate.ok).toBe(false);
  });

  it("is zero-safe for empty input and permutation invariant", () => {
    const empty = projectLedger({
      accounts: [],
      entries: [],
      throughDate: "2025-01-31",
    });
    expect(empty).toEqual({
      ok: true,
      value: {
        throughDate: "2025-01-31",
        accounts: [],
        netWorthByCurrency: [],
        incomeExpenseByCurrency: [],
      },
    });

    const created = createTransfer(
      {
        id: "t1",
        sourceEntryId: "t1-src",
        destinationEntryId: "t1-dest",
        fromAccountId: "acct-a",
        toAccountId: "acct-b",
        sourceAmount: { currency: "NGN", minorUnits: "30000" },
        destinationAmount: { currency: "NGN", minorUnits: "30000" },
        effectiveDate: "2025-01-10",
        description: "Transfer",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    if (!created.ok) throw new Error("setup failed");
    const income = incomeEntry("i1", "50000", { effectiveDate: "2025-01-05" });
    const original = entry("e1", { amount: { currency: "NGN", minorUnits: "1000" } });
    const refund = refundEntry("r1", "200", "e1");
    const reversed = entry("e2", { amount: { currency: "NGN", minorUnits: "900" } });
    const fee = entry("fee-1", {
      amount: { currency: "NGN", minorUnits: "500" },
      linkedTransferId: "t1",
    });
    const allocations: ReceiptAllocation[] = [
      {
        id: "a1",
        entryId: "e1",
        categoryId: "cat-food",
        amount: { currency: "NGN", minorUnits: "600" },
      },
      {
        id: "a2",
        entryId: "e1",
        categoryId: "cat-transport",
        amount: { currency: "NGN", minorUnits: "400" },
      },
    ];
    const corrections: EntryCorrection[] = [
      { kind: "reverse", id: "c1", targetEntryId: "e2", recordedAt: createdAt, createdBy: "u1" },
    ];
    const transferCorrections: TransferCorrection[] = [
      {
        kind: "replace",
        id: "tc1",
        transferId: "t1",
        recordedAt: createdAt,
        createdBy: "u1",
        replacement: {
          sourceAmount: { currency: "NGN", minorUnits: "20000" },
          destinationAmount: { currency: "NGN", minorUnits: "20000" },
          effectiveDate: "2025-01-11",
          description: "Corrected transfer",
        },
      },
    ];
    const allEntries = [...created.value.entries, income, original, refund, reversed, fee];
    const forward = projectLedger(
      baseInput({
        entries: allEntries,
        allocations,
        corrections,
        transfers: [created.value.transfer],
        transferCorrections,
      }),
    );
    const shuffled = projectLedger(
      baseInput({
        entries: [...allEntries].reverse(),
        allocations: [...allocations].reverse(),
        corrections: [...corrections],
        transfers: [created.value.transfer],
        transferCorrections: [...transferCorrections],
      }),
    );
    expect(forward.ok).toBe(true);
    expect(shuffled.ok).toBe(true);
    if (forward.ok && shuffled.ok) {
      expect(forward.value).toEqual(shuffled.value);
      expect(forward.value.accounts[0]).toMatchObject({
        accountId: "acct-a",
        balanceSignedMinorUnits: "128700",
      });
      expect(forward.value.incomeExpenseByCurrency[0]).toEqual({
        currency: "NGN",
        incomeSignedMinorUnits: "50000",
        netExpenseSignedMinorUnits: "1300",
        netSignedMinorUnits: "48700",
      });
    }
  });

  it("validates transfer inputs independently", () => {
    const created = createdSameCurrencyTransfer("t1", "30000", "30000");
    expect(validateTransfer(created.transfer, accounts).ok).toBe(true);
    const folded = foldLedger(
      { entries: created.entries },
      { accounts, categories },
    );
    // Transfer legs without their group are rejected by projections, not ledger folding.
    expect(folded.ok).toBe(true);
  });
});

describe("projection allocation conservative validation", () => {
  it("rejects input allocations targeting transfer legs instead of discarding them", () => {
    const created = createTransfer(
      {
        id: "t1",
        sourceEntryId: "t1-src",
        destinationEntryId: "t1-dest",
        fromAccountId: "acct-a",
        toAccountId: "acct-b",
        sourceAmount: { currency: "NGN", minorUnits: "30000" },
        destinationAmount: { currency: "NGN", minorUnits: "30000" },
        effectiveDate: "2025-01-10",
        description: "Transfer",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    if (!created.ok) throw new Error("setup failed");
    const result = projectLedger(
      baseInput({
        entries: [...created.value.entries],
        transfers: [created.value.transfer],
        allocations: [
          {
            id: "a1",
            entryId: "t1-src",
            categoryId: "cat-food",
            amount: { currency: "NGN", minorUnits: "30000" },
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.issues.some((issue) => issue.code === "invalid-allocation-target"),
      ).toBe(true);
    }
  });
});

describe("projection reversal of split entries", () => {
  it("folds a reversed split expense to zero without rejecting stored allocations", () => {
    const original = entry("e1", {
      amount: { currency: "NGN", minorUnits: "1000" },
      categoryId: "cat-food",
    });
    const allocations: ReceiptAllocation[] = [
      {
        id: "a1",
        entryId: "e1",
        categoryId: "cat-food",
        amount: { currency: "NGN", minorUnits: "600" },
      },
      {
        id: "a2",
        entryId: "e1",
        categoryId: "cat-transport",
        amount: { currency: "NGN", minorUnits: "400" },
      },
    ];
    const result = projectLedger(
      baseInput({
        entries: [original],
        allocations,
        corrections: [
          {
            kind: "reverse",
            id: "c1",
            targetEntryId: "e1",
            recordedAt: createdAt,
            createdBy: "u1",
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.accounts[0]).toMatchObject({
      accountId: "acct-a",
      activitySignedMinorUnits: "0",
      balanceSignedMinorUnits: "100000",
    });
    expect(result.value.incomeExpenseByCurrency[0]).toEqual({
      currency: "NGN",
      incomeSignedMinorUnits: "0",
      netExpenseSignedMinorUnits: "0",
      netSignedMinorUnits: "0",
    });
  });
});
