import { parseIsoMonth, monthRange } from "./dates";
import { validateId } from "./ids";
import {
  bigIntToSignedMinorUnits,
  validatePositiveMoney,
  type CurrencyCode,
  type SignedMinorUnits,
} from "./money";
import {
  foldLedger,
  type EntryCorrection,
  type LedgerEntry,
  type ReceiptAllocation,
} from "./ledger";
import type {
  Category,
  FinancialAccount,
  Payee,
} from "./ownership";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export type BudgetScope =
  | { kind: "overall" }
  | { kind: "category"; categoryId: string };

export interface MonthlyBudget {
  id: string;
  ownerUserId: string;
  month: string;
  scope: BudgetScope;
  limit: { currency: CurrencyCode; minorUnits: string };
}

export interface BudgetWarning {
  readonly code: string;
  readonly message: string;
  readonly currencies?: readonly CurrencyCode[];
  readonly entryId?: string;
}

export interface BudgetStatus {
  readonly budgetId: string;
  readonly currency: CurrencyCode;
  readonly month: string;
  readonly limitMinorUnits: string;
  readonly consumedMinorUnits: SignedMinorUnits | null;
  readonly remainingMinorUnits: SignedMinorUnits | null;
  readonly overBudget: boolean | null;
  readonly complete: boolean;
  readonly warnings: readonly BudgetWarning[];
}

export interface BudgetStatusInput {
  readonly budget: MonthlyBudget;
  readonly entries: readonly LedgerEntry[];
  readonly accounts: readonly FinancialAccount[];
  readonly corrections?: readonly EntryCorrection[];
  readonly allocations?: readonly ReceiptAllocation[];
  readonly categories?: readonly Category[];
  readonly payees?: readonly Payee[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateMonthlyBudget(
  value: unknown,
  path = "budget",
): DomainResult<MonthlyBudget> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-budget", "Monthly budget must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const owner = validateId(value.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  const month = parseIsoMonth(value.month, `${path}.month`);
  if (!month.ok) issues.push(...month.issues);
  if (!isPlainObject(value.scope)) {
    issues.push(
      makeIssue("invalid-budget", "Budget scope must be an object.", `${path}.scope`),
    );
  } else if (value.scope.kind === "overall") {
    // Overall scope has no additional fields.
  } else if (value.scope.kind === "category") {
    const categoryId = validateId(
      value.scope.categoryId,
      `${path}.scope.categoryId`,
    );
    if (!categoryId.ok) issues.push(...categoryId.issues);
  } else {
    issues.push(
      makeIssue(
        "invalid-budget",
        'Budget scope kind must be "overall" or "category".',
        `${path}.scope.kind`,
      ),
    );
  }
  const limit = validatePositiveMoney(value.limit, `${path}.limit`);
  if (!limit.ok) issues.push(...limit.issues);
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as MonthlyBudget };
}

function compareWarnings(a: BudgetWarning, b: BudgetWarning): number {
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.message !== b.message) return a.message < b.message ? -1 : 1;
  const aEntry = a.entryId ?? "";
  const bEntry = b.entryId ?? "";
  if (aEntry !== bEntry) return aEntry < bEntry ? -1 : 1;
  const aCurrencies = (a.currencies ?? []).join(",");
  const bCurrencies = (b.currencies ?? []).join(",");
  return aCurrencies < bCurrencies ? -1 : aCurrencies > bCurrencies ? 1 : 0;
}

export function computeBudgetStatus(
  input: BudgetStatusInput,
): DomainResult<BudgetStatus> {
  const validatedBudget = validateMonthlyBudget(input.budget);
  if (!validatedBudget.ok) return validatedBudget;
  const budget = validatedBudget.value;
  const range = monthRange(budget.month);
  if (!range.ok) return range;

  const folded = foldLedger(
    {
      entries: input.entries,
      ...(input.corrections === undefined ? {} : { corrections: input.corrections }),
      ...(input.allocations === undefined ? {} : { allocations: input.allocations }),
    },
    {
      accounts: input.accounts,
      ...(input.categories === undefined ? {} : { categories: input.categories }),
      ...(input.payees === undefined ? {} : { payees: input.payees }),
    },
  );
  if (!folded.ok) return folded;

  const ledger = folded.value;
  const entriesById = new Map(ledger.entries.map((entry) => [entry.id, entry]));
  const allocationsByEntry = new Map<string, ReceiptAllocation[]>();
  for (const allocation of ledger.allocations) {
    const list = allocationsByEntry.get(allocation.entryId) ?? [];
    list.push(allocation);
    allocationsByEntry.set(allocation.entryId, list);
  }

  const budgetCurrency = budget.limit.currency;
  const limit = BigInt(budget.limit.minorUnits);
  const scope = budget.scope;
  const offendingCurrencies = new Set<string>();
  const warnings: BudgetWarning[] = [];
  let consumed = 0n;

  for (const entry of ledger.entries) {
    if (entry.effectiveDate < range.value.start) continue;
    if (entry.effectiveDate >= range.value.endExclusive) continue;
    if (entry.kind !== "expense" && entry.kind !== "refund") continue;
    if (entry.reversed) continue;

    const entryAmount = BigInt(entry.amount.minorUnits);
    const entryCurrency = entry.amount.currency;
    const allocations = allocationsByEntry.get(entry.id) ?? [];

    if (scope.kind === "overall") {
      if (entryCurrency !== budgetCurrency) {
        offendingCurrencies.add(entryCurrency);
      } else if (entry.kind === "expense") {
        consumed += entryAmount;
      } else {
        consumed -= entryAmount;
      }
      continue;
    }

    const scopeCategoryId = scope.categoryId;

    if (entry.kind === "expense") {
      if (allocations.length > 0) {
        let attributed = 0n;
        for (const allocation of allocations) {
          if (allocation.categoryId === scopeCategoryId) {
            attributed += BigInt(allocation.amount.minorUnits);
          }
        }
        if (attributed > 0n) {
          if (entryCurrency !== budgetCurrency) offendingCurrencies.add(entryCurrency);
          else consumed += attributed;
        }
      } else if (entry.categoryId === scopeCategoryId) {
        if (entryCurrency !== budgetCurrency) offendingCurrencies.add(entryCurrency);
        else consumed += entryAmount;
      }
      continue;
    }

    // Refund attribution
    if (allocations.length > 0) {
      let attributed = 0n;
      for (const allocation of allocations) {
        if (allocation.categoryId === scopeCategoryId) {
          attributed += BigInt(allocation.amount.minorUnits);
        }
      }
      if (attributed > 0n) {
        if (entryCurrency !== budgetCurrency) offendingCurrencies.add(entryCurrency);
        else consumed -= attributed;
      }
      continue;
    }

    const original =
      entry.refundOfEntryId === undefined
        ? undefined
        : entriesById.get(entry.refundOfEntryId);
    const originalAllocations =
      original === undefined ? [] : (allocationsByEntry.get(original.id) ?? []);
    const originalIsSplit = originalAllocations.length > 0;
    if (originalIsSplit) {
      const touchesScope = originalAllocations.some(
        (allocation) => allocation.categoryId === scopeCategoryId,
      );
      if (touchesScope) {
        if (entryCurrency !== budgetCurrency) {
          offendingCurrencies.add(entryCurrency);
        }
        warnings.push({
          code: "incomplete-split-refund",
          message:
            "Refund of a split expense has no allocations and cannot be attributed to a category.",
          entryId: entry.id,
          ...(entryCurrency !== budgetCurrency
            ? { currencies: [entryCurrency] }
            : {}),
        });
      }
      continue;
    }
    const attributionCategoryId =
      entry.categoryId !== undefined ? entry.categoryId : original?.categoryId;
    if (attributionCategoryId === scopeCategoryId) {
      if (entryCurrency !== budgetCurrency) offendingCurrencies.add(entryCurrency);
      else consumed -= entryAmount;
    }
  }

  if (offendingCurrencies.size > 0) {
    const currencies = [...offendingCurrencies].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    warnings.push({
      code: "incompatible-currency",
      message: `Budget includes data in incompatible currencies: ${currencies.join(", ")}.`,
      currencies,
    });
  }
  warnings.sort(compareWarnings);

  if (warnings.length > 0) {
    return {
      ok: true,
      value: {
        budgetId: budget.id,
        currency: budgetCurrency,
        month: budget.month,
        limitMinorUnits: budget.limit.minorUnits,
        consumedMinorUnits: null,
        remainingMinorUnits: null,
        overBudget: null,
        complete: false,
        warnings,
      },
    };
  }

  const remaining = limit - consumed;
  return {
    ok: true,
    value: {
      budgetId: budget.id,
      currency: budgetCurrency,
      month: budget.month,
      limitMinorUnits: budget.limit.minorUnits,
      consumedMinorUnits: bigIntToSignedMinorUnits(consumed),
      remainingMinorUnits: bigIntToSignedMinorUnits(remaining),
      overBudget: consumed > limit,
      complete: true,
      warnings: [],
    },
  };
}
