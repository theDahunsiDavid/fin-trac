import { daysBetweenDates, monthRange, parseIsoDate, parseIsoMonth } from "./dates";
import {
  validatePositiveMoney,
  type CurrencyCode,
  type Money,
  type SignedMinorUnits,
} from "./money";
import { validateId } from "./ids";
import type {
  BudgetId,
  FinancialAccountId,
  GoalId,
  RecurringObligationId,
  UserId,
} from "./ids";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export type ObligationStatus = "active" | "ended";

export interface RecurringObligation {
  id: string;
  ownerUserId: string;
  name: string;
  amount: Money;
  dueDay: number;
  status: ObligationStatus;
}

export type ExpectedIncomeStatus = "expected" | "received" | "cancelled";

export interface ExpectedIncome {
  id: string;
  ownerUserId: string;
  name: string;
  amount: Money;
  expectedDate: string;
  status: ExpectedIncomeStatus;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function clonePlain<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => clonePlain(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      result[key] = clonePlain(nested);
    }
    return result as T;
  }
  return value;
}

export function validateRecurringObligation(
  value: unknown,
  path = "obligation",
): DomainResult<RecurringObligation> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-obligation", "Recurring obligation must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const owner = validateId(value.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  if (!isNonEmptyString(value.name)) {
    issues.push(
      makeIssue(
        "invalid-obligation",
        "Obligation name must be non-empty.",
        `${path}.name`,
      ),
    );
  }
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) issues.push(...amount.issues);
  if (
    typeof value.dueDay !== "number" ||
    !Number.isInteger(value.dueDay) ||
    value.dueDay < 1 ||
    value.dueDay > 31
  ) {
    issues.push(
      makeIssue(
        "invalid-obligation",
        "dueDay must be an integer between 1 and 31.",
        `${path}.dueDay`,
      ),
    );
  }
  if (value.status !== "active" && value.status !== "ended") {
    issues.push(
      makeIssue(
        "invalid-obligation",
        'Obligation status must be "active" or "ended".',
        `${path}.status`,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: clonePlain(value as unknown as RecurringObligation) };
}

export interface ObligationOccurrence {
  readonly obligationId: string;
  readonly month: string;
  readonly dueDate: string;
  readonly amount: Money;
}

export function materializeObligationOccurrence(
  obligation: RecurringObligation,
  month: string,
): DomainResult<ObligationOccurrence> {
  const validObligation = validateRecurringObligation(obligation);
  if (!validObligation.ok) return validObligation;
  const validMonth = parseIsoMonth(month, "month");
  if (!validMonth.ok) return validMonth;
  const range = monthRange(validMonth.value);
  if (!range.ok) return range;
  const daysInMonth = daysBetweenDates(
    range.value.start,
    range.value.endExclusive,
  );
  if (!daysInMonth.ok) return daysInMonth;
  const dueDay = Math.min(validObligation.value.dueDay, daysInMonth.value);
  const dueDate = `${validMonth.value}-${String(dueDay).padStart(2, "0")}`;
  const validDate = parseIsoDate(dueDate, "dueDate");
  if (!validDate.ok) return validDate;
  return {
    ok: true,
    value: {
      obligationId: validObligation.value.id,
      month: validMonth.value,
      dueDate: validDate.value,
      amount: {
        currency: validObligation.value.amount.currency,
        minorUnits: validObligation.value.amount.minorUnits,
      },
    },
  };
}

export function validateExpectedIncome(
  value: unknown,
  path = "expectedIncome",
): DomainResult<ExpectedIncome> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-expected-income", "Expected income must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const owner = validateId(value.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  if (!isNonEmptyString(value.name)) {
    issues.push(
      makeIssue(
        "invalid-expected-income",
        "Expected income name must be non-empty.",
        `${path}.name`,
      ),
    );
  }
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) issues.push(...amount.issues);
  const expectedDate = parseIsoDate(value.expectedDate, `${path}.expectedDate`);
  if (!expectedDate.ok) issues.push(...expectedDate.issues);
  if (
    value.status !== "expected" &&
    value.status !== "received" &&
    value.status !== "cancelled"
  ) {
    issues.push(
      makeIssue(
        "invalid-expected-income",
        'Expected income status must be "expected", "received", or "cancelled".',
        `${path}.status`,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: clonePlain(value as unknown as ExpectedIncome) };
}

export interface SafeToSpendRequest {
  ownerUserId: UserId;
  reportingCurrency: CurrencyCode;
  asOfDate: string;
  throughDate: string;
  accountIds: readonly FinancialAccountId[];
  budgetIds?: readonly BudgetId[];
  goalIds?: readonly GoalId[];
  obligationIds?: readonly RecurringObligationId[];
  expectedIncomeIds?: readonly string[];
}

export type SafeToSpendResult =
  | { status: "withheld"; reasons: readonly string[] }
  | {
      status: "available";
      reportingCurrency: CurrencyCode;
      availableMinorUnits: SignedMinorUnits;
      warnings: readonly string[];
    };
