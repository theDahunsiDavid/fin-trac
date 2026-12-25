import { describe, expect, it } from "vitest";
import { compareBalanceObservation, validateBalanceObservation, type BalanceObservation } from "./balances";
import type { FinancialAccount } from "./ownership";
import type { LedgerEntry } from "./ledger";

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
    id: "acct-usd",
    ownerUserId: "u1",
    name: "USD Wallet",
    kind: "wallet",
    currency: "USD",
    status: "active",
    createdAt,
  },
];

const entries: LedgerEntry[] = [
  {
    id: "e1",
    accountId: "acct-a",
    kind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits: "30000" },
    effectiveDate: "2025-01-10",
    description: "Groceries",
    recordedAt: "2025-01-10T10:00:00Z",
    createdBy: "u1",
    provenance: { kind: "manual" },
  },
];

function observation(overrides: Partial<BalanceObservation> = {}): BalanceObservation {
  return {
    id: "bal-1",
    accountId: "acct-a",
    ownerUserId: "u1",
    currency: "NGN",
    balanceMinorUnits: "70000",
    asOf: "2025-01-31",
    observedAt: "2025-01-31T23:00:00Z",
    sourceDocumentId: "doc-1",
    ...overrides,
  };
}

describe("balance observations", () => {
  it("validates observation fields and canonical signed strings", () => {
    expect(validateBalanceObservation(observation()).ok).toBe(true);
    expect(validateBalanceObservation({ ...observation(), balanceMinorUnits: "-0" }).ok).toBe(false);
    expect(validateBalanceObservation({ ...observation(), balanceMinorUnits: "+1" }).ok).toBe(false);
    expect(validateBalanceObservation({ ...observation(), asOf: "2025-02-29" }).ok).toBe(false);
    expect(validateBalanceObservation({ ...observation(), currency: "XYZ" }).ok).toBe(false);
    expect(
      validateBalanceObservation({ ...observation(), observedAt: "2025-01-31" }).ok,
    ).toBe(false);
  });

  it("returns an exact comparison without mutating inputs", () => {
    const input = { accounts, entries };
    const snapshot = structuredClone(input);
    const result = compareBalanceObservation(observation(), input);
    expect(result).toEqual({
      ok: true,
      value: {
        observationId: "bal-1",
        accountId: "acct-a",
        currency: "NGN",
        asOf: "2025-01-31",
        observedSignedMinorUnits: "70000",
        projectedSignedMinorUnits: "70000",
        driftSignedMinorUnits: "0",
        status: "exact",
      },
    });
    expect(input).toEqual(snapshot);
  });

  it("reports signed drift without adjusting entries or balances", () => {
    const under = compareBalanceObservation(
      observation({ balanceMinorUnits: "68000" }),
      { accounts, entries },
    );
    expect(under.ok).toBe(true);
    if (under.ok) {
      expect(under.value).toMatchObject({
        status: "drift",
        projectedSignedMinorUnits: "70000",
        driftSignedMinorUnits: "-2000",
      });
    }

    const over = compareBalanceObservation(
      observation({ balanceMinorUnits: "72000" }),
      { accounts, entries },
    );
    expect(over.ok).toBe(true);
    if (over.ok) expect(over.value.driftSignedMinorUnits).toBe("2000");

    const negative = compareBalanceObservation(
      observation({ balanceMinorUnits: "-500" }),
      { accounts, entries },
    );
    expect(negative.ok).toBe(true);
    if (negative.ok) expect(negative.value.driftSignedMinorUnits).toBe("-70500");

    const after = compareBalanceObservation(observation(), { accounts, entries });
    expect(after.ok).toBe(true);
    if (after.ok) expect(after.value.status).toBe("exact");
  });

  it("projects only through the observation as-of date", () => {
    const result = compareBalanceObservation(
      observation({ asOf: "2025-01-05", balanceMinorUnits: "100000" }),
      { accounts, entries },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        status: "exact",
        projectedSignedMinorUnits: "100000",
      });
    }
  });

  it("rejects missing accounts and currency mismatches", () => {
    const missing = compareBalanceObservation(
      observation({ accountId: "missing" }),
      { accounts, entries },
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.issues[0].code).toBe("missing-account");

    const mismatch = compareBalanceObservation(
      observation({ currency: "USD" }),
      { accounts, entries },
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.issues[0].code).toBe("currency-mismatch");
  });
});
