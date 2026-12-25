import { compareIsoDates, parseIsoDate, type IsoDate } from "./dates";
import {
  bigIntToSignedMinorUnits,
  type CurrencyCode,
  type SignedMinorUnits,
} from "./money";
import {
  accountClassForKind,
  validateFinancialAccount,
  type AccountClass,
  type AccountKind,
  type Category,
  type FinancialAccount,
  type Payee,
} from "./ownership";
import {
  foldEntryCorrections,
  validateEffectiveLedger,
  type EffectiveEntry,
  type EntryCorrection,
  type LedgerEntry,
  type ReceiptAllocation,
} from "./ledger";
import {
  buildTransferLegEffectiveEntries,
  foldTransfers,
  type Transfer,
  type TransferCorrection,
} from "./transfers";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export interface ProjectionInput {
  readonly accounts: readonly FinancialAccount[];
  readonly entries: readonly LedgerEntry[];
  readonly corrections?: readonly EntryCorrection[];
  readonly allocations?: readonly ReceiptAllocation[];
  readonly transfers?: readonly Transfer[];
  readonly transferCorrections?: readonly TransferCorrection[];
  readonly throughDate: IsoDate;
  readonly categories?: readonly Category[];
  readonly payees?: readonly Payee[];
}

export interface AccountProjection {
  readonly accountId: string;
  readonly ownerUserId: string;
  readonly kind: AccountKind;
  readonly accountClass: AccountClass;
  readonly currency: CurrencyCode;
  readonly openingSignedMinorUnits: SignedMinorUnits;
  readonly activitySignedMinorUnits: SignedMinorUnits;
  readonly balanceSignedMinorUnits: SignedMinorUnits;
}

export interface CurrencyNetWorth {
  readonly currency: CurrencyCode;
  readonly assetSignedMinorUnits: SignedMinorUnits;
  readonly liabilitySignedMinorUnits: SignedMinorUnits;
  readonly netSignedMinorUnits: SignedMinorUnits;
}

export interface CurrencyIncomeExpense {
  readonly currency: CurrencyCode;
  readonly incomeSignedMinorUnits: SignedMinorUnits;
  readonly netExpenseSignedMinorUnits: SignedMinorUnits;
  readonly netSignedMinorUnits: SignedMinorUnits;
}

export interface LedgerProjection {
  readonly throughDate: IsoDate;
  readonly accounts: readonly AccountProjection[];
  readonly netWorthByCurrency: readonly CurrencyNetWorth[];
  readonly incomeExpenseByCurrency: readonly CurrencyIncomeExpense[];
}

function signedOpening(account: FinancialAccount): bigint {
  const opening = account.openingBalance;
  if (!opening) return 0n;
  const magnitude = BigInt(opening.amount.minorUnits);
  return opening.direction === "inflow" ? magnitude : -magnitude;
}

function signedEntryAmount(entry: EffectiveEntry): bigint {
  if (entry.reversed) return 0n;
  const magnitude = BigInt(entry.amount.minorUnits);
  return entry.direction === "inflow" ? magnitude : -magnitude;
}

export function projectLedger(
  input: ProjectionInput,
): DomainResult<LedgerProjection> {
  const throughDate = parseIsoDate(input.throughDate, "throughDate");
  if (!throughDate.ok) return throughDate;
  const issues: DomainIssue[] = [];

  const accountList = Array.from(input.accounts as readonly unknown[]);
  const accountsById = new Map<string, FinancialAccount>();
  accountList.forEach((account, index) => {
    const valid = validateFinancialAccount(account, `accounts[${index}]`);
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (accountsById.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-account-id",
          `Duplicate account ID "${valid.value.id}".`,
          `accounts[${index}].id`,
        ),
      );
      return;
    }
    accountsById.set(valid.value.id, valid.value);
  });
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  const accounts = accountList as readonly FinancialAccount[];

  const entries = Array.from(input.entries as readonly unknown[]) as LedgerEntry[];
  const transferList = Array.from((input.transfers ?? []) as readonly unknown[]);
  const transferCorrections = Array.from(
    (input.transferCorrections ?? []) as readonly unknown[],
  );
  const foldedEntries = foldEntryCorrections(entries, input.corrections ?? []);
  if (!foldedEntries.ok) return foldedEntries;

  const foldedTransfers = foldTransfers(
    transferList as Transfer[],
    transferCorrections as TransferCorrection[],
    entries as LedgerEntry[],
    accounts,
  );
  if (!foldedTransfers.ok) return foldedTransfers;

  const transferIds = new Set(foldedTransfers.value.map((item) => item.transferId));
  for (const entry of foldedEntries.value) {
    if (entry.linkedTransferId === undefined) continue;
    if (!transferIds.has(entry.linkedTransferId)) {
      issues.push(
        makeIssue(
          "missing-linked-transfer",
          `Linked fee references unknown transfer "${entry.linkedTransferId}".`,
          `entries.${entry.id}.linkedTransferId`,
        ),
      );
    }
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const combinedEntries: EffectiveEntry[] = [
    ...foldedEntries.value.filter((entry) => entry.kind !== "transfer"),
    ...buildTransferLegEffectiveEntries(foldedTransfers.value),
  ];
  const folded = validateEffectiveLedger(
    {
      entries: combinedEntries,
      allocations: input.allocations ?? [],
    },
    {
      accounts,
      ...(input.categories === undefined ? {} : { categories: input.categories }),
      ...(input.payees === undefined ? {} : { payees: input.payees }),
    },
  );
  if (!folded.ok) return folded;

  const activityByAccount = new Map<string, bigint>();
  for (const account of accounts) activityByAccount.set(account.id, 0n);

  const currencies = new Set<string>(
    accounts.map((account) => account.currency),
  );
  const incomeByCurrency = new Map<string, bigint>();
  const netExpenseByCurrency = new Map<string, bigint>();
  for (const currency of currencies) {
    incomeByCurrency.set(currency, 0n);
    netExpenseByCurrency.set(currency, 0n);
  }

  for (const entry of folded.value.entries) {
    if (compareIsoDates(entry.effectiveDate, throughDate.value) > 0) continue;
    const amount = signedEntryAmount(entry);
    activityByAccount.set(
      entry.accountId,
      (activityByAccount.get(entry.accountId) ?? 0n) + amount,
    );
    if (entry.kind === "transfer") continue;
    const currency = entry.amount.currency;
    currencies.add(currency);
    if (!incomeByCurrency.has(currency)) incomeByCurrency.set(currency, 0n);
    if (!netExpenseByCurrency.has(currency)) netExpenseByCurrency.set(currency, 0n);
    const magnitude = entry.reversed ? 0n : BigInt(entry.amount.minorUnits);
    if (entry.kind === "income") {
      incomeByCurrency.set(
        currency,
        (incomeByCurrency.get(currency) ?? 0n) + magnitude,
      );
    } else if (entry.kind === "expense") {
      netExpenseByCurrency.set(
        currency,
        (netExpenseByCurrency.get(currency) ?? 0n) + magnitude,
      );
    } else if (entry.kind === "refund") {
      netExpenseByCurrency.set(
        currency,
        (netExpenseByCurrency.get(currency) ?? 0n) - magnitude,
      );
    }
  }

  const sortedAccounts = [...accounts].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const accountProjections: AccountProjection[] = [];
  const assetTotals = new Map<string, bigint>();
  const liabilityTotals = new Map<string, bigint>();
  for (const currency of currencies) {
    assetTotals.set(currency, 0n);
    liabilityTotals.set(currency, 0n);
  }
  for (const account of sortedAccounts) {
    const opening = signedOpening(account);
    const activity = activityByAccount.get(account.id) ?? 0n;
    const balance = opening + activity;
    const accountClass = accountClassForKind(account.kind);
    accountProjections.push({
      accountId: account.id,
      ownerUserId: account.ownerUserId,
      kind: account.kind,
      accountClass,
      currency: account.currency,
      openingSignedMinorUnits: bigIntToSignedMinorUnits(opening),
      activitySignedMinorUnits: bigIntToSignedMinorUnits(activity),
      balanceSignedMinorUnits: bigIntToSignedMinorUnits(balance),
    });
    if (accountClass === "asset") {
      assetTotals.set(
        account.currency,
        (assetTotals.get(account.currency) ?? 0n) + balance,
      );
    } else {
      liabilityTotals.set(
        account.currency,
        (liabilityTotals.get(account.currency) ?? 0n) + balance,
      );
    }
  }

  const sortedCurrencies = [...currencies].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const netWorthByCurrency: CurrencyNetWorth[] = sortedCurrencies.map(
    (currency) => {
      const asset = assetTotals.get(currency) ?? 0n;
      const liability = liabilityTotals.get(currency) ?? 0n;
      return {
        currency,
        assetSignedMinorUnits: bigIntToSignedMinorUnits(asset),
        liabilitySignedMinorUnits: bigIntToSignedMinorUnits(liability),
        netSignedMinorUnits: bigIntToSignedMinorUnits(asset + liability),
      };
    },
  );
  const incomeExpenseByCurrency: CurrencyIncomeExpense[] = sortedCurrencies.map(
    (currency) => {
      const income = incomeByCurrency.get(currency) ?? 0n;
      const netExpense = netExpenseByCurrency.get(currency) ?? 0n;
      return {
        currency,
        incomeSignedMinorUnits: bigIntToSignedMinorUnits(income),
        netExpenseSignedMinorUnits: bigIntToSignedMinorUnits(netExpense),
        netSignedMinorUnits: bigIntToSignedMinorUnits(income - netExpense),
      };
    },
  );

  return {
    ok: true,
    value: {
      throughDate: throughDate.value,
      accounts: accountProjections,
      netWorthByCurrency,
      incomeExpenseByCurrency,
    },
  };
}
