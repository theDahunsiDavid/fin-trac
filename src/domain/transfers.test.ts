import { describe, expect, it } from "vitest";
import { createTransfer, foldTransfers, validateTransfer, type Transfer, type TransferCorrection } from "./transfers";
import type { FinancialAccount } from "./ownership";
import { validateLedgerEntry } from "./ledger";
import type { ExchangeRate } from "./money";

const createdAt = "2025-01-01T00:00:00Z";

const ngnAccount: FinancialAccount = {
  id: "acct-ngn",
  ownerUserId: "u1",
  name: "GT Bank",
  kind: "bank",
  currency: "NGN",
  status: "active",
  createdAt,
};
const ngnAccount2: FinancialAccount = {
  id: "acct-opay",
  ownerUserId: "u1",
  name: "OPay",
  kind: "wallet",
  currency: "NGN",
  status: "active",
  createdAt,
};
const usdAccount: FinancialAccount = {
  id: "acct-usd",
  ownerUserId: "u1",
  name: "USD Wallet",
  kind: "wallet",
  currency: "USD",
  status: "active",
  createdAt,
};
const closedAccount: FinancialAccount = {
  ...ngnAccount2,
  id: "acct-closed",
  status: "closed",
};

const accounts: FinancialAccount[] = [ngnAccount, ngnAccount2, usdAccount, closedAccount];

const usdToNgnRate: ExchangeRate = {
  baseCurrency: "USD",
  quoteCurrency: "NGN",
  rate: "150.0",
  asOfDate: "2025-01-10",
  source: "test",
  fetchedAt: "2025-01-10T00:00:00Z",
};

function sameCurrencyTransfer(
  overrides: Partial<Transfer> = {},
): Transfer {
  return {
    id: "t1",
    fromAccountId: "acct-ngn",
    toAccountId: "acct-opay",
    sourceAmount: { currency: "NGN", minorUnits: "30000" },
    destinationAmount: { currency: "NGN", minorUnits: "30000" },
    effectiveDate: "2025-01-10",
    description: "Move to wallet",
    createdBy: "u1",
    recordedAt: "2025-01-10T10:00:00Z",
    ...overrides,
  };
}

function crossCurrencyTransfer(
  overrides: Partial<Transfer> = {},
): Transfer {
  return {
    id: "t-cross",
    fromAccountId: "acct-usd",
    toAccountId: "acct-ngn",
    sourceAmount: { currency: "USD", minorUnits: "10000" },
    destinationAmount: { currency: "NGN", minorUnits: "145000" },
    exchangeRate: usdToNgnRate,
    rounding: "half-up",
    effectiveDate: "2025-01-10",
    description: "Fund NGN account",
    createdBy: "u1",
    recordedAt: "2025-01-10T10:00:00Z",
    ...overrides,
  };
}

describe("transfer validation and creation", () => {
  it("creates same-currency transfers atomically with two linked immutable legs", () => {
    const created = createTransfer(
      {
        id: "t1",
        sourceEntryId: "leg-src",
        destinationEntryId: "leg-dest",
        fromAccountId: "acct-ngn",
        toAccountId: "acct-opay",
        sourceAmount: { currency: "NGN", minorUnits: "30000" },
        destinationAmount: { currency: "NGN", minorUnits: "30000" },
        effectiveDate: "2025-01-10",
        description: "Move to wallet",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.entries).toHaveLength(2);
    const [source, destination] = created.value.entries;
    expect(source).toMatchObject({
      id: "leg-src",
      accountId: "acct-ngn",
      kind: "transfer",
      direction: "outflow",
      transferId: "t1",
      transferLeg: "source",
      provenance: { kind: "manual" },
      amount: { currency: "NGN", minorUnits: "30000" },
    });
    expect(destination).toMatchObject({
      id: "leg-dest",
      accountId: "acct-opay",
      kind: "transfer",
      direction: "inflow",
      transferId: "t1",
      transferLeg: "destination",
      amount: { currency: "NGN", minorUnits: "30000" },
    });
    expect(validateLedgerEntry(source).ok).toBe(true);
    expect(validateLedgerEntry(destination).ok).toBe(true);
  });

  it("rejects same-currency transfers with mismatched amounts or rate metadata", () => {
    expect(
      validateTransfer(
        sameCurrencyTransfer({
          destinationAmount: { currency: "NGN", minorUnits: "29999" },
        }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(
      validateTransfer(
        sameCurrencyTransfer({ exchangeRate: usdToNgnRate }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(
      validateTransfer(sameCurrencyTransfer({ rounding: "down" }), accounts).ok,
    ).toBe(false);
  });

  it("accepts cross-currency actual settlement amounts that differ from rate conversion", () => {
    const transfer = crossCurrencyTransfer();
    expect(validateTransfer(transfer, accounts)).toEqual({
      ok: true,
      value: transfer,
    });
    const converted = 10000n * 1500n / 10n;
    expect(converted).toBe(1500000n);
    expect(transfer.destinationAmount.minorUnits).toBe("145000");
  });

  it("requires explicit matching exchange rate for cross-currency transfers", () => {
    expect(
      validateTransfer(
        crossCurrencyTransfer({ exchangeRate: undefined }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(
      validateTransfer(
        crossCurrencyTransfer({
          exchangeRate: { ...usdToNgnRate, baseCurrency: "EUR", quoteCurrency: "NGN" },
        }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(
      validateTransfer(
        crossCurrencyTransfer({
          sourceAmount: { currency: "NGN", minorUnits: "10000" },
        }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(
      validateTransfer(
        crossCurrencyTransfer({
          destinationAmount: { currency: "USD", minorUnits: "10000" },
        }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(validateTransfer(crossCurrencyTransfer({ rounding: "sideways" as never }), accounts).ok).toBe(false);
  });

  it("rejects missing, inactive, or identical accounts and duplicate leg IDs", () => {
    expect(
      validateTransfer(
        sameCurrencyTransfer({ fromAccountId: "missing" }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(
      validateTransfer(
        sameCurrencyTransfer({ toAccountId: "acct-closed" }),
        accounts,
      ).ok,
    ).toBe(false);
    expect(
      validateTransfer(
        sameCurrencyTransfer({ toAccountId: "acct-ngn" }),
        accounts,
      ).ok,
    ).toBe(false);

    const duplicateLegs = createTransfer(
      {
        id: "t1",
        sourceEntryId: "same",
        destinationEntryId: "same",
        fromAccountId: "acct-ngn",
        toAccountId: "acct-opay",
        sourceAmount: { currency: "NGN", minorUnits: "30000" },
        destinationAmount: { currency: "NGN", minorUnits: "30000" },
        effectiveDate: "2025-01-10",
        description: "Move",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    expect(duplicateLegs.ok).toBe(false);
    if (!duplicateLegs.ok) {
      expect(duplicateLegs.issues[0].code).toBe("duplicate-entry-id");
    }
  });

  it("preserves cross-currency rate and both actual amounts in created legs", () => {
    const created = createTransfer(
      {
        id: "t-cross",
        sourceEntryId: "leg-usd",
        destinationEntryId: "leg-ngn",
        fromAccountId: "acct-usd",
        toAccountId: "acct-ngn",
        sourceAmount: { currency: "USD", minorUnits: "10000" },
        destinationAmount: { currency: "NGN", minorUnits: "145000" },
        exchangeRate: usdToNgnRate,
        rounding: "half-up",
        effectiveDate: "2025-01-10",
        description: "Fund NGN",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const [source, destination] = created.value.entries;
    expect(source.amount).toEqual({ currency: "USD", minorUnits: "10000" });
    expect(destination.amount).toEqual({ currency: "NGN", minorUnits: "145000" });
    expect(created.value.transfer.exchangeRate).toEqual(usdToNgnRate);
  });
});

describe("transfer correction folding", () => {
  function legsFor(
    transfer: Transfer,
    accountsList: FinancialAccount[] = accounts,
  ) {
    const created = createTransfer(
      {
        id: transfer.id,
        sourceEntryId: `${transfer.id}-src`,
        destinationEntryId: `${transfer.id}-dest`,
        fromAccountId: transfer.fromAccountId,
        toAccountId: transfer.toAccountId,
        sourceAmount: transfer.sourceAmount,
        destinationAmount: transfer.destinationAmount,
        ...(transfer.exchangeRate === undefined
          ? {}
          : { exchangeRate: transfer.exchangeRate }),
        ...(transfer.rounding === undefined ? {} : { rounding: transfer.rounding }),
        effectiveDate: transfer.effectiveDate,
        description: transfer.description,
        createdBy: transfer.createdBy,
        recordedAt: transfer.recordedAt,
      },
      accountsList,
    );
    if (!created.ok) throw new Error("test setup failed");
    return created.value.entries;
  }

  it("replaces both legs and reverses both legs, order-independently", () => {
    const transfer = sameCurrencyTransfer();
    const entries = legsFor(transfer);
    const replace: TransferCorrection = {
      kind: "replace",
      id: "tc1",
      transferId: "t1",
      recordedAt: createdAt,
      createdBy: "u1",
      replacement: {
        sourceAmount: { currency: "NGN", minorUnits: "25000" },
        destinationAmount: { currency: "NGN", minorUnits: "25000" },
        effectiveDate: "2025-01-12",
        description: "Corrected transfer",
      },
    };
    const reverse: TransferCorrection = {
      kind: "reverse",
      id: "tc2",
      transferId: "t1",
      supersedes: "tc1",
      recordedAt: createdAt,
      createdBy: "u1",
    };
    const forward = foldTransfers([transfer], [replace, reverse], entries, accounts);
    const backward = foldTransfers([transfer], [reverse, replace], entries, accounts);
    expect(forward.ok).toBe(true);
    expect(backward.ok).toBe(true);
    if (forward.ok && backward.ok) {
      expect(forward.value).toEqual(backward.value);
      expect(forward.value[0]).toMatchObject({
        transferId: "t1",
        reversed: true,
        sourceAmount: { currency: "NGN", minorUnits: "0" },
        destinationAmount: { currency: "NGN", minorUnits: "0" },
      });
    }

    const replaced = foldTransfers([transfer], [replace], entries, accounts);
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      expect(replaced.value[0]).toMatchObject({
        reversed: false,
        sourceAmount: { currency: "NGN", minorUnits: "25000" },
        destinationAmount: { currency: "NGN", minorUnits: "25000" },
        effectiveDate: "2025-01-12",
        description: "Corrected transfer",
      });
    }
  });

  it("replaces cross-currency settlement amounts and rejects invalid rate metadata", () => {
    const transfer = crossCurrencyTransfer();
    const entries = legsFor(transfer);
    const replacement = foldTransfers(
      [transfer],
      [
        {
          kind: "replace",
          id: "tc1",
          transferId: "t-cross",
          recordedAt: createdAt,
          createdBy: "u1",
          replacement: {
            sourceAmount: { currency: "USD", minorUnits: "12000" },
            destinationAmount: { currency: "NGN", minorUnits: "175000" },
            exchangeRate: { ...usdToNgnRate, rate: "149.0" },
            effectiveDate: "2025-01-11",
            description: "Updated",
          },
        },
      ],
      entries,
      accounts,
    );
    expect(replacement.ok).toBe(true);
    if (replacement.ok) {
      expect(replacement.value[0].sourceAmount).toEqual({
        currency: "USD",
        minorUnits: "12000",
      });
      expect(replacement.value[0].destinationAmount).toEqual({
        currency: "NGN",
        minorUnits: "175000",
      });
      expect(replacement.value[0].exchangeRate?.rate).toBe("149.0");
    }

    const badReplacement = foldTransfers(
      [transfer],
      [
        {
          kind: "replace",
          id: "tc1",
          transferId: "t-cross",
          recordedAt: createdAt,
          createdBy: "u1",
          replacement: {
            sourceAmount: { currency: "USD", minorUnits: "12000" },
            destinationAmount: { currency: "NGN", minorUnits: "175000" },
            effectiveDate: "2025-01-11",
            description: "Updated",
          },
        },
      ],
      entries,
      accounts,
    );
    expect(badReplacement.ok).toBe(false);
  });

  it("detects conflicting heads, supersedes cycles, and missing targets", () => {
    const transfer = sameCurrencyTransfer();
    const entries = legsFor(transfer);
    const makeReplace = (id: string, amount: string, supersedes?: string): TransferCorrection => ({
      kind: "replace",
      id,
      transferId: "t1",
      ...(supersedes === undefined ? {} : { supersedes }),
      recordedAt: createdAt,
      createdBy: "u1",
      replacement: {
        sourceAmount: { currency: "NGN", minorUnits: amount },
        destinationAmount: { currency: "NGN", minorUnits: amount },
        effectiveDate: "2025-01-12",
        description: "Updated",
      },
    });

    const conflicting = foldTransfers(
      [transfer],
      [makeReplace("tc1", "10000"), makeReplace("tc2", "20000")],
      entries,
      accounts,
    );
    expect(conflicting.ok).toBe(false);
    if (!conflicting.ok) {
      expect(conflicting.issues[0].code).toBe("conflicting-corrections");
    }

    const cycle = foldTransfers(
      [transfer],
      [makeReplace("tc1", "10000", "tc2"), makeReplace("tc2", "20000", "tc1")],
      entries,
      accounts,
    );
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) expect(cycle.issues[0].code).toBe("correction-cycle");

    const missingTarget = foldTransfers(
      [transfer],
      [
        {
          kind: "reverse",
          id: "tc1",
          transferId: "missing",
          recordedAt: createdAt,
          createdBy: "u1",
        },
      ],
      entries,
      accounts,
    );
    expect(missingTarget.ok).toBe(false);
  });

  it("rejects orphan, duplicate, and missing transfer legs", () => {
    const transfer = sameCurrencyTransfer();
    const entries = legsFor(transfer);

    const orphanLeg = {
      ...entries[0],
      id: "orphan",
      transferId: "unknown",
    };
    const orphan = foldTransfers([transfer], [], [entries[0], entries[1], orphanLeg], accounts);
    expect(orphan.ok).toBe(false);
    if (!orphan.ok) {
      expect(orphan.issues.some((issue) => issue.code === "orphan-transfer-leg")).toBe(true);
    }

    const missingLeg = foldTransfers([transfer], [], [entries[0]], accounts);
    expect(missingLeg.ok).toBe(false);
    if (!missingLeg.ok) {
      expect(missingLeg.issues.some((issue) => issue.code === "missing-transfer-leg")).toBe(true);
    }

    const duplicateLeg = { ...entries[0], id: "dup-source" };
    const duplicate = foldTransfers([transfer], [], [...entries, duplicateLeg], accounts);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.issues.some((issue) => issue.code === "duplicate-transfer-leg")).toBe(true);
    }

    const duplicateIdLeg = { ...entries[1], id: entries[0].id };
    const duplicateId = foldTransfers(
      [transfer],
      [],
      [entries[0], duplicateIdLeg],
      accounts,
    );
    expect(duplicateId.ok).toBe(false);
    if (!duplicateId.ok) {
      expect(duplicateId.issues.some((issue) => issue.code === "duplicate-entry-id")).toBe(
        true,
      );
    }
  });
});


describe("transfer immutability hardening", () => {
  it("does not alias caller-owned amounts or exchange rate in created transfer output", () => {
    const sourceAmount = { currency: "USD", minorUnits: "10000" };
    const destinationAmount = { currency: "NGN", minorUnits: "145000" };
    const exchangeRate = { ...usdToNgnRate };
    const created = createTransfer(
      {
        id: "t-cross",
        sourceEntryId: "leg-usd",
        destinationEntryId: "leg-ngn",
        fromAccountId: "acct-usd",
        toAccountId: "acct-ngn",
        sourceAmount,
        destinationAmount,
        exchangeRate,
        rounding: "half-up",
        effectiveDate: "2025-01-10",
        description: "Fund NGN",
        createdBy: "u1",
        recordedAt: "2025-01-10T10:00:00Z",
      },
      accounts,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    (sourceAmount as { minorUnits: string }).minorUnits = "1";
    (destinationAmount as { minorUnits: string }).minorUnits = "2";
    exchangeRate.rate = "999";

    expect(created.value.transfer.sourceAmount.minorUnits).toBe("10000");
    expect(created.value.transfer.destinationAmount.minorUnits).toBe("145000");
    expect(created.value.transfer.exchangeRate?.rate).toBe("150.0");
    expect(created.value.entries[0].amount.minorUnits).toBe("10000");
    expect(created.value.entries[1].amount.minorUnits).toBe("145000");

    const sourceLeg = created.value.entries[0];
    const destinationLeg = created.value.entries[1];
    expect(sourceLeg.provenance).not.toBe(destinationLeg.provenance);
    (sourceLeg.amount as { minorUnits: string }).minorUnits = "8888";
    expect(created.value.transfer.sourceAmount.minorUnits).toBe("10000");
    expect(destinationLeg.amount.minorUnits).toBe("145000");
  });

  it("reports specific validation issues for invalid transfers", () => {
    const mismatched = validateTransfer(
      sameCurrencyTransfer({
        destinationAmount: { currency: "NGN", minorUnits: "29999" },
      }),
      accounts,
    );
    expect(mismatched.ok).toBe(false);
    if (!mismatched.ok) {
      expect(
        mismatched.issues.some((issue) => issue.code === "transfer-amount-mismatch"),
      ).toBe(true);
    }

    const missingRate = validateTransfer(
      crossCurrencyTransfer({ exchangeRate: undefined }),
      accounts,
    );
    expect(missingRate.ok).toBe(false);
    if (!missingRate.ok) {
      expect(missingRate.issues.some((issue) => issue.code === "missing-exchange-rate")).toBe(
        true,
      );
    }
  });
});
