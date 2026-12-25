import { describe, expect, it } from "vitest";
import { computeBudgetStatus, validateMonthlyBudget, type MonthlyBudget } from "./budgets";
import type { EntryCorrection, LedgerEntry, ReceiptAllocation } from "./ledger";
import type { Category, FinancialAccount } from "./ownership";

const createdAt = "2025-01-01T00:00:00Z";

const accounts: FinancialAccount[] = [
  {
    id: "acct-ngn",
    ownerUserId: "u1",
    name: "GT Bank",
    kind: "bank",
    currency: "NGN",
    status: "active",
    createdAt,
  },
  {
    id: "acct-usd",
    ownerUserId: "u1",
    name: "USD Wallet",
    kind: "wallet",
    currency: "USD",
    status: "active",
    createdAt,
  },
];

const categories: Category[] = [
  { id: "cat-food", ownerUserId: "u1", name: "Food" },
  { id: "cat-transport", ownerUserId: "u1", name: "Transport" },
];

function overallBudget(overrides: Partial<MonthlyBudget> = {}): MonthlyBudget {
  return {
    id: "b1",
    ownerUserId: "u1",
    month: "2025-01",
    scope: { kind: "overall" },
    limit: { currency: "NGN", minorUnits: "100000" },
    ...overrides,
  };
}

function categoryBudget(categoryId: string, overrides: Partial<MonthlyBudget> = {}): MonthlyBudget {
  return overallBudget({
    scope: { kind: "category", categoryId },
    ...overrides,
  });
}

function entry(
  id: string,
  overrides: Partial<LedgerEntry> = {},
): LedgerEntry {
  return {
    id,
    accountId: "acct-ngn",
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

describe("monthly budget validation", () => {
  it("accepts overall and category scopes with positive supported limits", () => {
    expect(validateMonthlyBudget(overallBudget())).toEqual({
      ok: true,
      value: overallBudget(),
    });
    expect(validateMonthlyBudget(categoryBudget("cat-food")).ok).toBe(true);
    expect(validateMonthlyBudget({ ...overallBudget(), month: "2025-13" }).ok).toBe(false);
    expect(
      validateMonthlyBudget({
        ...overallBudget(),
        limit: { currency: "NGN", minorUnits: "0" },
      }).ok,
    ).toBe(false);
    expect(
      validateMonthlyBudget({
        ...overallBudget(),
        limit: { currency: "XYZ", minorUnits: "100" },
      }).ok,
    ).toBe(false);
    expect(
      validateMonthlyBudget({ ...overallBudget(), scope: { kind: "category" } } as never).ok,
    ).toBe(false);
  });
});

describe("budget status", () => {
  it("returns exact zeros for an empty month", () => {
    const result = computeBudgetStatus({
      budget: overallBudget(),
      entries: [],
      accounts,
      categories,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        budgetId: "b1",
        currency: "NGN",
        month: "2025-01",
        limitMinorUnits: "100000",
        consumedMinorUnits: "0",
        remainingMinorUnits: "100000",
        overBudget: false,
        complete: true,
        warnings: [],
      },
    });
  });

  it("sums expenses and refunds in the month, includes fees, and excludes transfers and income", () => {
    const entries: LedgerEntry[] = [
      entry("expense-1", { amount: { currency: "NGN", minorUnits: "30000" } }),
      entry("fee-1", {
        amount: { currency: "NGN", minorUnits: "500" },
        linkedTransferId: "t1",
      }),
      entry("refund-1", {
        kind: "refund",
        direction: "inflow",
        amount: { currency: "NGN", minorUnits: "5000" },
        refundOfEntryId: "expense-1",
      }),
      entry("income-1", {
        kind: "income",
        direction: "inflow",
        amount: { currency: "NGN", minorUnits: "99999" },
        effectiveDate: "2025-01-05",
      }),
      entry("transfer-leg", {
        kind: "transfer",
        direction: "outflow",
        transferId: "t1",
        transferLeg: "source",
        amount: { currency: "NGN", minorUnits: "20000" },
      }),
      entry("next-month", {
        effectiveDate: "2025-02-01",
        amount: { currency: "NGN", minorUnits: "99999" },
      }),
    ];
    const result = computeBudgetStatus({
      budget: overallBudget(),
      entries,
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        consumedMinorUnits: "25500",
        remainingMinorUnits: "74500",
        overBudget: false,
        complete: true,
      });
    }
  });

  it("uses folded replacements and reversals", () => {
    const entries = [
      entry("e1", { amount: { currency: "NGN", minorUnits: "5000" } }),
      entry("e2", { amount: { currency: "NGN", minorUnits: "2000" } }),
    ];
    const corrections: EntryCorrection[] = [
      {
        kind: "replace",
        id: "c1",
        targetEntryId: "e1",
        recordedAt: createdAt,
        createdBy: "u1",
        replacement: {
          amount: { currency: "NGN", minorUnits: "3000" },
          effectiveDate: "2025-01-11",
          description: "Corrected",
        },
      },
      {
        kind: "reverse",
        id: "c2",
        targetEntryId: "e2",
        recordedAt: createdAt,
        createdBy: "u1",
      },
    ];
    const result = computeBudgetStatus({
      budget: overallBudget(),
      entries,
      corrections,
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.consumedMinorUnits).toBe("3000");
      expect(result.value.overBudget).toBe(false);
    }
  });

  it("flags over-budget with a signed remaining amount", () => {
    const result = computeBudgetStatus({
      budget: overallBudget({ limit: { currency: "NGN", minorUnits: "10000" } }),
      entries: [entry("e1", { amount: { currency: "NGN", minorUnits: "12000" } })],
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        consumedMinorUnits: "12000",
        remainingMinorUnits: "-2000",
        overBudget: true,
        complete: true,
      });
    }
  });

  it("attributes category budgets by exact allocations or entry category, reducing for refunds", () => {
    const entries: LedgerEntry[] = [
      entry("food-1", {
        amount: { currency: "NGN", minorUnits: "3000" },
        categoryId: "cat-food",
      }),
      entry("transport-1", {
        amount: { currency: "NGN", minorUnits: "2000" },
        categoryId: "cat-transport",
      }),
      entry("split-1", {
        amount: { currency: "NGN", minorUnits: "1000" },
        categoryId: "cat-transport",
      }),
      entry("food-refund", {
        kind: "refund",
        direction: "inflow",
        amount: { currency: "NGN", minorUnits: "500" },
        refundOfEntryId: "food-1",
        categoryId: "cat-food",
      }),
    ];
    const allocations: ReceiptAllocation[] = [
      {
        id: "a1",
        entryId: "split-1",
        categoryId: "cat-food",
        amount: { currency: "NGN", minorUnits: "600" },
      },
      {
        id: "a2",
        entryId: "split-1",
        categoryId: "cat-transport",
        amount: { currency: "NGN", minorUnits: "400" },
      },
    ];
    const result = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
      entries,
      allocations,
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        consumedMinorUnits: "3100",
        remainingMinorUnits: "96900",
        overBudget: false,
        complete: true,
      });
    }
  });

  it("flags a split refund without complete allocations as incomplete", () => {
    const entries: LedgerEntry[] = [
      entry("split-1", {
        amount: { currency: "NGN", minorUnits: "1000" },
      }),
      entry("refund-1", {
        kind: "refund",
        direction: "inflow",
        amount: { currency: "NGN", minorUnits: "200" },
        refundOfEntryId: "split-1",
        categoryId: "cat-food",
      }),
    ];
    const allocations: ReceiptAllocation[] = [
      {
        id: "a1",
        entryId: "split-1",
        categoryId: "cat-food",
        amount: { currency: "NGN", minorUnits: "600" },
      },
      {
        id: "a2",
        entryId: "split-1",
        categoryId: "cat-transport",
        amount: { currency: "NGN", minorUnits: "400" },
      },
    ];
    const result = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
      entries,
      allocations,
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        consumedMinorUnits: null,
        remainingMinorUnits: null,
        overBudget: null,
        complete: false,
      });
      expect(result.value.warnings[0]).toMatchObject({
        code: "incomplete-split-refund",
        entryId: "refund-1",
      });
    }
  });

  it("reports incomplete status and offending currencies for relevant foreign-currency data", () => {
    const overall = computeBudgetStatus({
      budget: overallBudget(),
      entries: [
        entry("usd-expense", {
          accountId: "acct-usd",
          amount: { currency: "USD", minorUnits: "5000" },
        }),
      ],
      accounts,
      categories,
    });
    expect(overall.ok).toBe(true);
    if (overall.ok) {
      expect(overall.value).toMatchObject({
        consumedMinorUnits: null,
        remainingMinorUnits: null,
        overBudget: null,
        complete: false,
      });
      expect(overall.value.warnings).toEqual([
        {
          code: "incompatible-currency",
          message: "Budget includes data in incompatible currencies: USD.",
          currencies: ["USD"],
        },
      ]);
    }

    const unrelatedForeign = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
      entries: [
        entry("usd-transport", {
          accountId: "acct-usd",
          categoryId: "cat-transport",
          amount: { currency: "USD", minorUnits: "5000" },
        }),
      ],
      accounts,
      categories,
    });
    expect(unrelatedForeign.ok).toBe(true);
    if (unrelatedForeign.ok) {
      expect(unrelatedForeign.value).toMatchObject({
        consumedMinorUnits: "0",
        complete: true,
        warnings: [],
      });
    }

    const relevantForeign = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
      entries: [
        entry("usd-food", {
          accountId: "acct-usd",
          categoryId: "cat-food",
          amount: { currency: "USD", minorUnits: "5000" },
        }),
      ],
      accounts,
      categories,
    });
    expect(relevantForeign.ok).toBe(true);
    if (relevantForeign.ok) {
      expect(relevantForeign.value.complete).toBe(false);
      expect(relevantForeign.value.warnings[0].currencies).toEqual(["USD"]);
    }
  });
});


describe("budget regression hardening", () => {
  it("uses the original expense category for an unclassified unsplit refund", () => {
    const entries: LedgerEntry[] = [
      entry("food-1", {
        amount: { currency: "NGN", minorUnits: "1000" },
        categoryId: "cat-food",
      }),
      entry("refund-1", {
        kind: "refund",
        direction: "inflow",
        amount: { currency: "NGN", minorUnits: "200" },
        refundOfEntryId: "food-1",
      }),
    ];
    const result = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
      entries,
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        consumedMinorUnits: "800",
        remainingMinorUnits: "99200",
        complete: true,
        warnings: [],
      });
    }
  });

  it("stops counting an expense in a category budget after a replacement removes its category", () => {
    const original = entry("e1", {
      amount: { currency: "NGN", minorUnits: "5000" },
      categoryId: "cat-food",
    });
    const correction: EntryCorrection = {
      kind: "replace",
      id: "c1",
      targetEntryId: "e1",
      recordedAt: createdAt,
      createdBy: "u1",
      replacement: {
        amount: { currency: "NGN", minorUnits: "5000" },
        effectiveDate: "2025-01-10",
        description: "Uncategorized",
      },
    };
    const categoryResult = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
      entries: [original],
      corrections: [correction],
      accounts,
      categories,
    });
    expect(categoryResult.ok).toBe(true);
    if (categoryResult.ok) {
      expect(categoryResult.value.consumedMinorUnits).toBe("0");
      expect(categoryResult.value.complete).toBe(true);
    }

    const overallResult = computeBudgetStatus({
      budget: overallBudget(),
      entries: [original],
      corrections: [correction],
      accounts,
      categories,
    });
    expect(overallResult.ok).toBe(true);
    if (overallResult.ok) {
      expect(overallResult.value.consumedMinorUnits).toBe("5000");
    }
  });

  it("respects inclusive month start and end with exclusive next-month boundary", () => {
    const entries: LedgerEntry[] = [
      entry("dec", { effectiveDate: "2024-12-31", amount: { currency: "NGN", minorUnits: "1000" } }),
      entry("jan-start", { effectiveDate: "2025-01-01", amount: { currency: "NGN", minorUnits: "2000" } }),
      entry("jan-end", { effectiveDate: "2025-01-31", amount: { currency: "NGN", minorUnits: "3000" } }),
      entry("feb", { effectiveDate: "2025-02-01", amount: { currency: "NGN", minorUnits: "4000" } }),
    ];
    const result = computeBudgetStatus({
      budget: overallBudget(),
      entries,
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.consumedMinorUnits).toBe("5000");
    }
  });

  it("includes offending currencies when a split refund is also foreign-currency data", () => {
    const entries: LedgerEntry[] = [
      entry("usd-split", {
        accountId: "acct-usd",
        amount: { currency: "USD", minorUnits: "1000" },
        categoryId: "cat-food",
      }),
      entry("usd-refund", {
        accountId: "acct-usd",
        kind: "refund",
        direction: "inflow",
        amount: { currency: "USD", minorUnits: "200" },
        refundOfEntryId: "usd-split",
      }),
    ];
    const allocations: ReceiptAllocation[] = [
      {
        id: "a1",
        entryId: "usd-split",
        categoryId: "cat-food",
        amount: { currency: "USD", minorUnits: "600" },
      },
      {
        id: "a2",
        entryId: "usd-split",
        categoryId: "cat-transport",
        amount: { currency: "USD", minorUnits: "400" },
      },
    ];
    const result = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
      entries,
      allocations,
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      consumedMinorUnits: null,
      remainingMinorUnits: null,
      overBudget: null,
      complete: false,
    });
    const incomplete = result.value.warnings.find(
      (warning) => warning.code === "incomplete-split-refund",
    );
    expect(incomplete).toMatchObject({
      entryId: "usd-refund",
      currencies: ["USD"],
    });
    const incompatible = result.value.warnings.find(
      (warning) => warning.code === "incompatible-currency",
    );
    expect(incompatible).toMatchObject({ currencies: ["USD"] });
  });
});

describe("budget reversal of split entries", () => {
  it("folds a reversed split expense to zero for a category budget", () => {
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
    const result = computeBudgetStatus({
      budget: categoryBudget("cat-food"),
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
      accounts,
      categories,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        consumedMinorUnits: "0",
        remainingMinorUnits: "100000",
        complete: true,
        warnings: [],
      });
    }
  });
});
