import { describe, expect, it } from "vitest";
import {
  computeGoalProgress,
  validateGoal,
  validateGoalMovement,
  type Goal,
  type GoalMovement,
} from "./goals";
import type { LedgerEntry } from "./ledger";

const createdAt = "2025-01-01T00:00:00Z";

const goal: Goal = {
  id: "g1",
  ownerUserId: "u1",
  name: "Emergency Fund",
  currency: "NGN",
  targetAmount: { currency: "NGN", minorUnits: "500000" },
  status: "active",
  createdAt,
};

const transferLeg: LedgerEntry = {
  id: "leg-1",
  accountId: "acct-1",
  kind: "transfer",
  direction: "outflow",
  amount: { currency: "NGN", minorUnits: "10000" },
  effectiveDate: "2025-01-10",
  description: "Transfer",
  recordedAt: createdAt,
  createdBy: "u1",
  provenance: { kind: "manual" },
  transferId: "t1",
  transferLeg: "source",
};

const transferDestinationLeg: LedgerEntry = {
  ...transferLeg,
  id: "leg-2",
  accountId: "acct-2",
  direction: "inflow",
  transferLeg: "destination",
};

function movement(
  id: string,
  kind: "contribution" | "withdrawal",
  minorUnits: string,
  overrides: Partial<GoalMovement> = {},
): GoalMovement {
  return {
    id,
    goalId: "g1",
    ownerUserId: "u1",
    kind,
    amount: { currency: "NGN", minorUnits },
    effectiveDate: "2025-01-10",
    recordedAt: createdAt,
    createdBy: "u1",
    ...overrides,
  };
}

describe("goal validation", () => {
  it("requires a positive supported target amount and validates optional starting amount", () => {
    expect(validateGoal(goal)).toEqual({ ok: true, value: goal });
    expect(validateGoal({ ...goal, targetAmount: undefined }).ok).toBe(false);
    expect(
      validateGoal({
        ...goal,
        targetAmount: { currency: "NGN", minorUnits: "0" },
      }).ok,
    ).toBe(false);
    expect(
      validateGoal({
        ...goal,
        targetAmount: { currency: "XYZ", minorUnits: "100" },
      }).ok,
    ).toBe(false);
    expect(
      validateGoal({
        ...goal,
        startingAmount: { currency: "USD", minorUnits: "100" },
      }).ok,
    ).toBe(false);
    expect(validateGoal({ ...goal, currency: "XYZ" }).ok).toBe(false);
    expect(validateGoal({ ...goal, status: "paused" }).ok).toBe(false);
  });

  it("validates goal movement shape and at most one explicit link", () => {
    const valid = movement("m1", "contribution", "1000", {
      linkedTransferId: "t1",
    });
    expect(validateGoalMovement(valid)).toEqual({ ok: true, value: valid });
    expect(
      validateGoalMovement({
        ...valid,
        linkedEntryId: "e1",
      }).ok,
    ).toBe(false);
    expect(
      validateGoalMovement({ ...valid, amount: { currency: "NGN", minorUnits: "0" } }).ok,
    ).toBe(false);
    expect(validateGoalMovement({ ...valid, kind: "bonus" }).ok).toBe(false);
  });
});

describe("goal progress", () => {
  it("defaults a missing starting amount to zero and handles empty movements", () => {
    const result = computeGoalProgress({ goal, movements: [], entries: [] });
    expect(result).toEqual({
      ok: true,
      value: {
        goalId: "g1",
        currency: "NGN",
        startingMinorUnits: "0",
        contributedMinorUnits: "0",
        withdrawnMinorUnits: "0",
        progressMinorUnits: "0",
        targetMinorUnits: "500000",
      },
    });
  });

  it("computes exact progress from starting amount, contributions, and withdrawals", () => {
    const withStarting: Goal = {
      ...goal,
      startingAmount: { currency: "NGN", minorUnits: "1000" },
    };
    const movements: GoalMovement[] = [
      movement("m1", "contribution", "500"),
      movement("m2", "contribution", "250"),
      movement("m3", "withdrawal", "100"),
    ];
    const forward = computeGoalProgress({
      goal: withStarting,
      movements,
      entries: [],
    });
    const shuffled = computeGoalProgress({
      goal: withStarting,
      movements: [...movements].reverse(),
      entries: [],
    });
    expect(forward).toEqual({
      ok: true,
      value: {
        goalId: "g1",
        currency: "NGN",
        startingMinorUnits: "1000",
        contributedMinorUnits: "750",
        withdrawnMinorUnits: "100",
        progressMinorUnits: "1650",
        targetMinorUnits: "500000",
      },
    });
    expect(shuffled).toEqual(forward);
  });

  it("rejects over-withdrawals and allows exact exhaustion", () => {
    const withStarting: Goal = {
      ...goal,
      startingAmount: { currency: "NGN", minorUnits: "100" },
    };
    const exact = computeGoalProgress({
      goal: withStarting,
      movements: [
        movement("m1", "contribution", "50"),
        movement("m2", "withdrawal", "150"),
      ],
      entries: [],
    });
    expect(exact.ok).toBe(true);
    if (exact.ok) expect(exact.value.progressMinorUnits).toBe("0");

    const excess = computeGoalProgress({
      goal: withStarting,
      movements: [
        movement("m1", "contribution", "50"),
        movement("m2", "withdrawal", "151"),
      ],
      entries: [],
    });
    expect(excess.ok).toBe(false);
    if (!excess.ok) expect(excess.issues[0].code).toBe("goal-over-withdrawn");
  });

  it("counts a linked transfer once, rejects transfer-leg links, and rejects duplicate link keys", () => {
    const linkedByTransfer = computeGoalProgress({
      goal,
      movements: [movement("m1", "contribution", "1000", { linkedTransferId: "t1" })],
      entries: [transferLeg, transferDestinationLeg],
    });
    expect(linkedByTransfer.ok).toBe(true);
    if (linkedByTransfer.ok) {
      expect(linkedByTransfer.value.progressMinorUnits).toBe("1000");
    }
    const reversedEntries = computeGoalProgress({
      goal,
      movements: [movement("m1", "contribution", "1000", { linkedTransferId: "t1" })],
      entries: [transferDestinationLeg, transferLeg],
    });
    expect(reversedEntries).toEqual(linkedByTransfer);

    const duplicateTransferLink = computeGoalProgress({
      goal,
      movements: [
        movement("m1", "contribution", "1000", { linkedTransferId: "t1" }),
        movement("m2", "contribution", "500", { linkedTransferId: "t1" }),
      ],
      entries: [transferLeg, transferDestinationLeg],
    });
    expect(duplicateTransferLink.ok).toBe(false);
    if (!duplicateTransferLink.ok) {
      expect(
        duplicateTransferLink.issues.some((issue) => issue.code === "duplicate-goal-link"),
      ).toBe(true);
    }

    const transferLegLink = computeGoalProgress({
      goal,
      movements: [movement("m1", "contribution", "1000", { linkedEntryId: "leg-1" })],
      entries: [transferLeg],
    });
    expect(transferLegLink.ok).toBe(false);
    if (!transferLegLink.ok) {
      expect(
        transferLegLink.issues.some(
          (issue) => issue.code === "transfer-leg-goal-link",
        ),
      ).toBe(true);
    }
  });

  it("rejects duplicate movement IDs, wrong goal/owner, currency mismatches, and missing links", () => {
    const duplicateIds = computeGoalProgress({
      goal,
      movements: [
        movement("m1", "contribution", "100"),
        movement("m1", "contribution", "200"),
      ],
      entries: [],
    });
    expect(duplicateIds.ok).toBe(false);
    if (!duplicateIds.ok) {
      expect(
        duplicateIds.issues.some((issue) => issue.code === "duplicate-movement-id"),
      ).toBe(true);
    }

    const mismatch = computeGoalProgress({
      goal,
      movements: [
        movement("m1", "contribution", "100", { goalId: "other" }),
        movement("m2", "contribution", "100", { ownerUserId: "u2" }),
        movement("m3", "contribution", "100", {
          amount: { currency: "USD", minorUnits: "100" },
        }),
        movement("m4", "contribution", "100", { linkedEntryId: "missing" }),
      ],
      entries: [],
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      const codes = mismatch.issues.map((issue) => issue.code);
      expect(codes).toContain("goal-movement-mismatch");
      expect(codes).toContain("goal-owner-mismatch");
      expect(codes).toContain("currency-mismatch");
      expect(codes).toContain("missing-goal-link");
    }
  });
});


describe("goal transfer link validation", () => {
  it("rejects missing and malformed transfer groups while accepting a coherent two-leg group", () => {
    const missing = computeGoalProgress({
      goal,
      movements: [movement("m1", "contribution", "1000", { linkedTransferId: "missing-transfer" })],
      entries: [transferLeg, transferDestinationLeg],
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.issues.some((issue) => issue.code === "missing-goal-transfer")).toBe(
        true,
      );
    }

    const oneLeg = computeGoalProgress({
      goal,
      movements: [movement("m1", "contribution", "1000", { linkedTransferId: "t1" })],
      entries: [transferLeg],
    });
    expect(oneLeg.ok).toBe(false);
    if (!oneLeg.ok) {
      expect(
        oneLeg.issues.some((issue) => issue.code === "invalid-goal-transfer-group"),
      ).toBe(true);
    }

    const duplicateSourceLeg = {
      ...transferLeg,
      id: "leg-3",
    };
    const duplicateGroup = computeGoalProgress({
      goal,
      movements: [movement("m1", "contribution", "1000", { linkedTransferId: "t1" })],
      entries: [transferLeg, duplicateSourceLeg],
    });
    expect(duplicateGroup.ok).toBe(false);
    if (!duplicateGroup.ok) {
      expect(
        duplicateGroup.issues.some(
          (issue) => issue.code === "invalid-goal-transfer-group",
        ),
      ).toBe(true);
    }

    const coherent = computeGoalProgress({
      goal,
      movements: [movement("m1", "contribution", "1000", { linkedTransferId: "t1" })],
      entries: [transferLeg, transferDestinationLeg],
    });
    expect(coherent.ok).toBe(true);
  });
});
