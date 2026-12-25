import { describe, expect, it } from "vitest";
import {
  createDecisionContextSnapshot,
  createDecisionReview,
  recordDecisionOutcome,
  validateDecisionOutcome,
  validateProposedPurchase,
  type DecisionContextSnapshot,
  type DecisionReview,
} from "./decision";

const createdAt = "2025-01-31T12:00:00Z";

function snapshotInput(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    asOfDate: "2025-01-31",
    month: "2025-01",
    reportingCurrency: "NGN",
    generatedAt: createdAt,
    accountBalances: [
      {
        accountId: "acct-b",
        currency: "NGN",
        balanceSignedMinorUnits: "-500",
        asOfDate: "2025-01-31",
      },
      {
        accountId: "acct-a",
        currency: "NGN",
        balanceSignedMinorUnits: "1000",
        asOfDate: "2025-01-31",
      },
    ],
    budgetStatuses: [
      {
        budgetId: "b2",
        month: "2025-02",
        currency: "NGN",
        limitMinorUnits: "50000",
        consumedMinorUnits: null,
        remainingMinorUnits: null,
        overBudget: null,
        complete: false,
        warnings: ["incomplete"],
      },
      {
        budgetId: "b1",
        month: "2025-01",
        currency: "NGN",
        limitMinorUnits: "100000",
        consumedMinorUnits: "30000",
        remainingMinorUnits: "70000",
        overBudget: false,
        complete: true,
        warnings: [],
      },
    ],
    goals: [
      {
        goalId: "g2",
        currency: "NGN",
        startingMinorUnits: "0",
        contributedMinorUnits: "500",
        withdrawnMinorUnits: "0",
        progressMinorUnits: "500",
        targetMinorUnits: "1000",
      },
      {
        goalId: "g1",
        currency: "NGN",
        startingMinorUnits: "100",
        contributedMinorUnits: "200",
        withdrawnMinorUnits: "50",
        progressMinorUnits: "250",
        targetMinorUnits: "1000",
      },
    ],
    obligations: [
      {
        id: "obl-2",
        ownerUserId: "u1",
        name: "Rent",
        amount: { currency: "NGN", minorUnits: "150000" },
        dueDay: 31,
        status: "active",
      },
      {
        id: "obl-1",
        ownerUserId: "u1",
        name: "Internet",
        amount: { currency: "NGN", minorUnits: "10000" },
        dueDay: 5,
        status: "ended",
      },
    ],
    expectedIncome: [
      {
        id: "inc-2",
        ownerUserId: "u1",
        name: "Salary",
        amount: { currency: "NGN", minorUnits: "500000" },
        expectedDate: "2025-02-25",
        status: "expected",
      },
      {
        id: "inc-1",
        ownerUserId: "u1",
        name: "Bonus",
        amount: { currency: "NGN", minorUnits: "100000" },
        expectedDate: "2025-02-01",
        status: "expected",
      },
    ],
    recentCashFlow: [
      {
        currency: "USD",
        incomeSignedMinorUnits: "0",
        netExpenseSignedMinorUnits: "0",
        netSignedMinorUnits: "0",
      },
      {
        currency: "NGN",
        incomeSignedMinorUnits: "500000",
        netExpenseSignedMinorUnits: "120000",
        netSignedMinorUnits: "380000",
      },
    ],
    priorDecisions: [
      {
        reviewId: "rev-2",
        createdAt: "2025-01-20T00:00:00Z",
        assessment: "caution",
        fundingAccountId: "acct-a",
        amount: { currency: "NGN", minorUnits: "5000" },
      },
      {
        reviewId: "rev-1",
        createdAt: "2025-01-10T00:00:00Z",
        assessment: "aligned",
        fundingAccountId: "acct-a",
        amount: { currency: "NGN", minorUnits: "2500" },
        outcome: "proceeded",
      },
    ],
    exchangeRates: [
      {
        baseCurrency: "USD",
        quoteCurrency: "NGN",
        rate: "150.0",
        asOfDate: "2025-01-31",
        source: "test",
        fetchedAt: createdAt,
      },
    ],
    warnings: ["z-warning", "a-warning"],
  };
}

function snapshot(): DecisionContextSnapshot {
  const result = createDecisionContextSnapshot(snapshotInput());
  if (!result.ok) throw new Error("test snapshot setup failed");
  return result.value;
}

function reviewInput(): Record<string, unknown> {
  return {
    id: "rev-1",
    ownerUserId: "u1",
    createdAt,
    proposedPurchase: {
      amount: { currency: "NGN", minorUnits: "5000" },
      fundingAccountId: "acct-a",
      categoryId: "cat-food",
      payeeId: "payee-1",
      goalId: "g1",
      proposedDate: "2025-02-01",
      note: "Lunch",
    },
    assessment: "caution",
    reasons: ["budget-near-limit"],
    context: snapshotInput(),
  };
}

describe("proposed purchase validation", () => {
  it("validates amounts, currencies, account, dates, and optional fields", () => {
    const valid = reviewInput().proposedPurchase;
    expect(validateProposedPurchase(valid).ok).toBe(true);
    expect(
      validateProposedPurchase({
        amount: { currency: "NGN", minorUnits: "0" },
        fundingAccountId: "acct-a",
        proposedDate: "2025-02-01",
      }).ok,
    ).toBe(false);
    expect(
      validateProposedPurchase({
        amount: { currency: "XYZ", minorUnits: "100" },
        fundingAccountId: "acct-a",
        proposedDate: "2025-02-01",
      }).ok,
    ).toBe(false);
    expect(
      validateProposedPurchase({
        amount: { currency: "NGN", minorUnits: "100" },
        fundingAccountId: "",
        proposedDate: "2025-02-01",
      }).ok,
    ).toBe(false);
    expect(
      validateProposedPurchase({
        amount: { currency: "NGN", minorUnits: "100" },
        fundingAccountId: "acct-a",
        proposedDate: "2025-02-29",
      }).ok,
    ).toBe(false);
  });
});

describe("decision context snapshot", () => {
  it("validates required fields, schema version, and money/currency shapes", () => {
    expect(createDecisionContextSnapshot(snapshotInput()).ok).toBe(true);
    expect(
      createDecisionContextSnapshot({ ...snapshotInput(), schemaVersion: 2 }).ok,
    ).toBe(false);
    const missing = snapshotInput();
    delete missing.accountBalances;
    expect(createDecisionContextSnapshot(missing).ok).toBe(false);
    expect(
      createDecisionContextSnapshot({ ...snapshotInput(), reportingCurrency: "XYZ" }).ok,
    ).toBe(false);
    expect(
      createDecisionContextSnapshot({
        ...snapshotInput(),
        accountBalances: [
          {
            accountId: "acct-a",
            currency: "NGN",
            balanceSignedMinorUnits: "-0",
            asOfDate: "2025-01-31",
          },
        ],
      }).ok,
    ).toBe(false);
    expect(
      createDecisionContextSnapshot({ ...snapshotInput(), generatedAt: "2025-01-31" }).ok,
    ).toBe(false);
  });

  it("rejects non-JSON-safe values such as BigInt", () => {
    const unsafe = { ...snapshotInput(), warnings: [1n as never] };
    const result = createDecisionContextSnapshot(unsafe);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.code === "non-json-safe")).toBe(true);
    }
  });

  it("sorts arrays deterministically and is order-independent", () => {
    const input = snapshotInput();
    const shuffled = snapshotInput();
    for (const field of [
      "accountBalances",
      "budgetStatuses",
      "goals",
      "obligations",
      "expectedIncome",
      "recentCashFlow",
      "priorDecisions",
      "exchangeRates",
      "warnings",
    ] as const) {
      shuffled[field] = [...(input[field] as unknown[])].reverse();
    }
    const forward = createDecisionContextSnapshot(input);
    const backward = createDecisionContextSnapshot(shuffled);
    expect(forward.ok).toBe(true);
    expect(backward.ok).toBe(true);
    if (forward.ok && backward.ok) {
      expect(forward.value).toEqual(backward.value);
      expect(forward.value.accountBalances.map((item) => item.accountId)).toEqual([
        "acct-a",
        "acct-b",
      ]);
      expect(forward.value.budgetStatuses.map((item) => item.budgetId)).toEqual([
        "b1",
        "b2",
      ]);
      expect(forward.value.goals.map((item) => item.goalId)).toEqual(["g1", "g2"]);
      expect(forward.value.obligations.map((item) => item.id)).toEqual([
        "obl-1",
        "obl-2",
      ]);
      expect(forward.value.expectedIncome.map((item) => item.id)).toEqual([
        "inc-1",
        "inc-2",
      ]);
      expect(forward.value.recentCashFlow.map((item) => item.currency)).toEqual([
        "NGN",
        "USD",
      ]);
      expect(forward.value.priorDecisions.map((item) => item.reviewId)).toEqual([
        "rev-1",
        "rev-2",
      ]);
      expect(forward.value.warnings).toEqual(["a-warning", "z-warning"]);
    }
  });

  it("round-trips through JSON without BigInt failures", () => {
    const value = snapshot();
    const roundTripped = JSON.parse(JSON.stringify(value));
    expect(roundTripped).toEqual(value);
  });
});

describe("decision reviews and outcomes", () => {
  it("creates a review with caller-supplied assessment and reasons", () => {
    const result = createDecisionReview(reviewInput());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.assessment).toBe("caution");
    expect(result.value.reasons).toEqual(["budget-near-limit"]);
    expect(result.value.outcome).toBeUndefined();

    for (const assessment of [
      "aligned",
      "caution",
      "conflicts-with-goal",
    ] as const) {
      const created = createDecisionReview({
        ...reviewInput(),
        assessment,
      });
      expect(created.ok).toBe(true);
      if (created.ok) expect(created.value.assessment).toBe(assessment);
    }

    const invalidAssessment = createDecisionReview({
      ...reviewInput(),
      assessment: "blocked",
    });
    expect(invalidAssessment.ok).toBe(false);
    const invalidReasons = createDecisionReview({
      ...reviewInput(),
      reasons: [5],
    });
    expect(invalidReasons.ok).toBe(false);
  });

  it("rejects invalid and non-JSON-safe contexts in reviews", () => {
    const invalidContext = createDecisionReview({
      ...reviewInput(),
      context: { ...snapshotInput(), schemaVersion: 3 },
    });
    expect(invalidContext.ok).toBe(false);
    const unsafe = createDecisionReview({
      ...reviewInput(),
      context: { ...snapshotInput(), warnings: [1n as never] },
    });
    expect(unsafe.ok).toBe(false);
  });

  it("records outcomes on a new review without mutating the original", () => {
    const created = createDecisionReview(reviewInput());
    if (!created.ok) throw new Error("review setup failed");
    const original: DecisionReview = created.value;
    const originalSnapshot = structuredClone(original);

    const outcome = {
      decision: "declined" as const,
      reason: "Would delay rent",
      recordedAt: "2025-02-02T00:00:00Z",
    };
    const recorded = recordDecisionOutcome(original, outcome);
    expect(recorded.ok).toBe(true);
    if (!recorded.ok) return;
    expect(recorded.value).not.toBe(original);
    expect(recorded.value.context).not.toBe(original.context);
    expect(recorded.value.proposedPurchase).not.toBe(original.proposedPurchase);
    expect(recorded.value.outcome).toEqual(outcome);
    expect(recorded.value.assessment).toBe("caution");
    expect(recorded.value.reasons).toEqual(["budget-near-limit"]);
    expect(recorded.value.context).toEqual(original.context);
    expect(recorded.value.proposedPurchase).toEqual(original.proposedPurchase);
    expect(original).toEqual(originalSnapshot);
    expect(original.outcome).toBeUndefined();
  });

  it("validates decision outcomes", () => {
    expect(
      validateDecisionOutcome({
        decision: "deferred",
        recordedAt: "2025-02-02T00:00:00Z",
      }).ok,
    ).toBe(true);
    expect(
      validateDecisionOutcome({
        decision: "proceeded",
        reason: 5,
        recordedAt: "2025-02-02T00:00:00Z",
      }).ok,
    ).toBe(false);
    expect(
      validateDecisionOutcome({
        decision: "proceeded",
        recordedAt: "2025-02-02",
      }).ok,
    ).toBe(false);
  });
});

describe("decision snapshot immutability hardening", () => {
  it("does not alias caller-owned obligations, expected income, or exchange rates", () => {
    const input = snapshotInput();
    const result = createDecisionContextSnapshot(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const obligationsInput = input.obligations as {
      amount: { minorUnits: string };
    }[];
    const expectedInput = input.expectedIncome as {
      amount: { minorUnits: string };
    }[];
    const ratesInput = input.exchangeRates as { rate: string }[];
    obligationsInput[0].amount.minorUnits = "1";
    expectedInput[0].amount.minorUnits = "2";
    ratesInput[0].rate = "999";

    expect(
      result.value.obligations.find((item) => item.id === "obl-2")?.amount.minorUnits,
    ).toBe("150000");
    expect(
      result.value.expectedIncome.find((item) => item.id === "inc-2")?.amount
        .minorUnits,
    ).toBe("500000");
    expect(result.value.exchangeRates[0].rate).toBe("150.0");
  });
});
