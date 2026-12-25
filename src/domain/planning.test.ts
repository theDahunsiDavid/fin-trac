import { describe, expect, it } from "vitest";
import {
  materializeObligationOccurrence,
  validateExpectedIncome,
  validateRecurringObligation,
  type ExpectedIncome,
  type RecurringObligation,
  type SafeToSpendRequest,
  type SafeToSpendResult,
} from "./planning";

const obligation: RecurringObligation = {
  id: "obl-1",
  ownerUserId: "u1",
  name: "Rent",
  amount: { currency: "NGN", minorUnits: "150000" },
  dueDay: 31,
  status: "active",
};

describe("recurring obligations", () => {
  it("validates positive amounts, due days 1-31, and active/ended status", () => {
    expect(validateRecurringObligation(obligation)).toEqual({
      ok: true,
      value: obligation,
    });
    expect(validateRecurringObligation({ ...obligation, dueDay: 0 }).ok).toBe(false);
    expect(validateRecurringObligation({ ...obligation, dueDay: 32 }).ok).toBe(false);
    expect(validateRecurringObligation({ ...obligation, dueDay: 1.5 }).ok).toBe(false);
    expect(validateRecurringObligation({ ...obligation, status: "paused" }).ok).toBe(false);
    expect(
      validateRecurringObligation({
        ...obligation,
        amount: { currency: "NGN", minorUnits: "0" },
      }).ok,
    ).toBe(false);
    expect(
      validateRecurringObligation({ ...obligation, status: "ended" }).ok,
    ).toBe(true);
  });

  it("clamps materialized occurrences to the last day of the month", () => {
    expect(materializeObligationOccurrence(obligation, "2024-02")).toEqual({
      ok: true,
      value: {
        obligationId: "obl-1",
        month: "2024-02",
        dueDate: "2024-02-29",
        amount: { currency: "NGN", minorUnits: "150000" },
      },
    });
    expect(materializeObligationOccurrence(obligation, "2025-02")).toEqual({
      ok: true,
      value: {
        obligationId: "obl-1",
        month: "2025-02",
        dueDate: "2025-02-28",
        amount: { currency: "NGN", minorUnits: "150000" },
      },
    });
    expect(materializeObligationOccurrence(obligation, "2025-04")).toEqual({
      ok: true,
      value: {
        obligationId: "obl-1",
        month: "2025-04",
        dueDate: "2025-04-30",
        amount: { currency: "NGN", minorUnits: "150000" },
      },
    });
    const midMonth = materializeObligationOccurrence(
      { ...obligation, dueDay: 15 },
      "2025-01",
    );
    expect(midMonth.ok).toBe(true);
    if (midMonth.ok) expect(midMonth.value.dueDate).toBe("2025-01-15");
    expect(materializeObligationOccurrence(obligation, "2025-13").ok).toBe(false);
  });
});

describe("expected income", () => {
  it("validates positive amounts, dates, and status", () => {
    const expected: ExpectedIncome = {
      id: "inc-1",
      ownerUserId: "u1",
      name: "Salary",
      amount: { currency: "NGN", minorUnits: "500000" },
      expectedDate: "2025-01-25",
      status: "expected",
    };
    expect(validateExpectedIncome(expected)).toEqual({ ok: true, value: expected });
    expect(validateExpectedIncome({ ...expected, status: "received" }).ok).toBe(true);
    expect(validateExpectedIncome({ ...expected, status: "cancelled" }).ok).toBe(true);
    expect(validateExpectedIncome({ ...expected, status: "guessed" }).ok).toBe(false);
    expect(validateExpectedIncome({ ...expected, expectedDate: "2025-02-29" }).ok).toBe(false);
    expect(
      validateExpectedIncome({
        ...expected,
        amount: { currency: "NGN", minorUnits: "0" },
      }).ok,
    ).toBe(false);
  });
});

describe("safe-to-spend contracts", () => {
  it("serializes request and conservative results as plain JSON without BigInt", () => {
    const request: SafeToSpendRequest = {
      ownerUserId: "u1",
      reportingCurrency: "NGN",
      asOfDate: "2025-01-31",
      throughDate: "2025-02-28",
      accountIds: ["acct-1", "acct-2"],
      budgetIds: ["b1"],
      goalIds: ["g1"],
      obligationIds: ["obl-1"],
      expectedIncomeIds: ["inc-1"],
    };
    expect(JSON.parse(JSON.stringify(request))).toEqual(request);

    const withheld: SafeToSpendResult = {
      status: "withheld",
      reasons: ["incomplete-account-coverage", "missing-exchange-rate"],
    };
    expect(JSON.parse(JSON.stringify(withheld))).toEqual(withheld);

    const available: SafeToSpendResult = {
      status: "available",
      reportingCurrency: "NGN",
      availableMinorUnits: "12345",
      warnings: ["stale-balance"],
    };
    expect(JSON.parse(JSON.stringify(available))).toEqual(available);
  });
});

describe("planning validation immutability", () => {
  it("clones obligation and expected-income validation outputs including nested extras", () => {
    const obligationInput = {
      ...obligation,
      extra: { nested: { keep: true } },
    };
    const validObligation = validateRecurringObligation(obligationInput);
    expect(validObligation.ok).toBe(true);
    if (!validObligation.ok) return;
    (
      (obligationInput.extra as { nested: { keep: boolean } }).nested
    ).keep = false;
    expect(
      (
        (validObligation.value as unknown as { extra: { nested: { keep: boolean } } })
          .extra.nested
      ).keep,
    ).toBe(true);

    const incomeInput = {
      id: "inc-1",
      ownerUserId: "u1",
      name: "Salary",
      amount: { currency: "NGN", minorUnits: "500000" },
      expectedDate: "2025-01-25",
      status: "expected",
      extra: { nested: { keep: true } },
    };
    const validIncome = validateExpectedIncome(incomeInput);
    expect(validIncome.ok).toBe(true);
    if (!validIncome.ok) return;
    (
      (incomeInput.extra as { nested: { keep: boolean } }).nested
    ).keep = false;
    expect(
      (
        (validIncome.value as unknown as { extra: { nested: { keep: boolean } } })
          .extra.nested
      ).keep,
    ).toBe(true);
  });
});
