import { parseIsoDate, parseIsoMonth, parseIsoTimestamp } from "./dates";
import { validateId } from "./ids";
import {
  validateCurrencyCode,
  validateExchangeRate,
  validateMinorUnits,
  validatePositiveMoney,
  validateSignedMinorUnits,
  type CurrencyCode,
  type ExchangeRate,
  type Money,
  type SignedMinorUnits,
} from "./money";
import type { GoalProgress } from "./goals";
import {
  validateExpectedIncome,
  validateRecurringObligation,
  type ExpectedIncome,
  type RecurringObligation,
} from "./planning";
import type { CurrencyIncomeExpense } from "./projections";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";
import { isJsonSafeValue } from "./safeValues";

export type DecisionAssessment = "aligned" | "caution" | "conflicts-with-goal";

export interface ProposedPurchase {
  amount: Money;
  fundingAccountId: string;
  categoryId?: string;
  payeeId?: string;
  goalId?: string;
  proposedDate: string;
  note?: string;
}

export interface AccountBalanceSummary {
  accountId: string;
  currency: CurrencyCode;
  balanceSignedMinorUnits: SignedMinorUnits;
  asOfDate: string;
}

export interface BudgetStatusSummary {
  budgetId: string;
  month: string;
  currency: CurrencyCode;
  limitMinorUnits: string;
  consumedMinorUnits: SignedMinorUnits | null;
  remainingMinorUnits: SignedMinorUnits | null;
  overBudget: boolean | null;
  complete: boolean;
  warnings: readonly string[];
}

export interface DecisionReviewSummary {
  reviewId: string;
  createdAt: string;
  assessment: DecisionAssessment;
  fundingAccountId: string;
  amount: Money;
  outcome?: "proceeded" | "declined" | "deferred";
}

export interface DecisionContextSnapshot {
  readonly schemaVersion: 1;
  readonly asOfDate: string;
  readonly month: string;
  readonly reportingCurrency: CurrencyCode;
  readonly generatedAt: string;
  readonly accountBalances: readonly AccountBalanceSummary[];
  readonly budgetStatuses: readonly BudgetStatusSummary[];
  readonly goals: readonly GoalProgress[];
  readonly obligations: readonly RecurringObligation[];
  readonly expectedIncome: readonly ExpectedIncome[];
  readonly recentCashFlow: readonly CurrencyIncomeExpense[];
  readonly priorDecisions: readonly DecisionReviewSummary[];
  readonly exchangeRates: readonly ExchangeRate[];
  readonly warnings: readonly string[];
}

export interface DecisionOutcome {
  decision: "proceeded" | "declined" | "deferred";
  reason?: string;
  recordedAt: string;
}

export interface DecisionReview {
  id: string;
  ownerUserId: string;
  createdAt: string;
  proposedPurchase: ProposedPurchase;
  assessment: DecisionAssessment;
  reasons: readonly string[];
  context: DecisionContextSnapshot;
  outcome?: DecisionOutcome;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateAssessment(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (
    value !== "aligned" &&
    value !== "caution" &&
    value !== "conflicts-with-goal"
  ) {
    issues.push(
      makeIssue(
        "invalid-assessment",
        'Assessment must be "aligned", "caution", or "conflicts-with-goal".',
        path,
      ),
    );
  }
}

export function validateProposedPurchase(
  value: unknown,
  path = "proposedPurchase",
): DomainResult<ProposedPurchase> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-purchase", "Proposed purchase must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) issues.push(...amount.issues);
  const funding = validateId(value.fundingAccountId, `${path}.fundingAccountId`);
  if (!funding.ok) issues.push(...funding.issues);
  for (const field of ["categoryId", "payeeId", "goalId"] as const) {
    if (value[field] !== undefined) {
      const id = validateId(value[field], `${path}.${field}`);
      if (!id.ok) issues.push(...id.issues);
    }
  }
  const date = parseIsoDate(value.proposedDate, `${path}.proposedDate`);
  if (!date.ok) issues.push(...date.issues);
  if (value.note !== undefined && typeof value.note !== "string") {
    issues.push(
      makeIssue(
        "invalid-purchase",
        "Note must be a string when present.",
        `${path}.note`,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  const purchase: ProposedPurchase = {
    amount: {
      currency: (value.amount as Money).currency,
      minorUnits: (value.amount as Money).minorUnits,
    },
    fundingAccountId: value.fundingAccountId as string,
    ...(value.categoryId === undefined
      ? {}
      : { categoryId: value.categoryId as string }),
    ...(value.payeeId === undefined ? {} : { payeeId: value.payeeId as string }),
    ...(value.goalId === undefined ? {} : { goalId: value.goalId as string }),
    proposedDate: value.proposedDate as string,
    ...(value.note === undefined ? {} : { note: value.note as string }),
  };
  return { ok: true, value: purchase };
}

export function validateDecisionOutcome(
  value: unknown,
  path = "outcome",
): DomainResult<DecisionOutcome> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-outcome", "Decision outcome must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  if (
    value.decision !== "proceeded" &&
    value.decision !== "declined" &&
    value.decision !== "deferred"
  ) {
    issues.push(
      makeIssue(
        "invalid-outcome",
        'Decision must be "proceeded", "declined", or "deferred".',
        `${path}.decision`,
      ),
    );
  }
  if (value.reason !== undefined && typeof value.reason !== "string") {
    issues.push(
      makeIssue(
        "invalid-outcome",
        "Reason must be a string when present.",
        `${path}.reason`,
      ),
    );
  }
  const recordedAt = parseIsoTimestamp(value.recordedAt, `${path}.recordedAt`);
  if (!recordedAt.ok) issues.push(...recordedAt.issues);
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return {
    ok: true,
    value: {
      decision: value.decision as DecisionOutcome["decision"],
      ...(value.reason === undefined ? {} : { reason: value.reason as string }),
      recordedAt: value.recordedAt as string,
    },
  };
}

export function createDecisionContextSnapshot(
  value: unknown,
): DomainResult<DecisionContextSnapshot> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "invalid-context-snapshot",
          "Decision context snapshot must be an object.",
          "context",
        ),
      ],
    };
  }
  if (!isJsonSafeValue(value)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "non-json-safe",
          "Decision context snapshot must contain only JSON-safe values.",
          "context",
        ),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  if (value.schemaVersion !== 1) {
    issues.push(
      makeIssue(
        "unsupported-schema-version",
        "Decision context snapshot schemaVersion must be 1.",
        "context.schemaVersion",
      ),
    );
  }
  const asOfDate = parseIsoDate(value.asOfDate, "context.asOfDate");
  if (!asOfDate.ok) issues.push(...asOfDate.issues);
  const month = parseIsoMonth(value.month, "context.month");
  if (!month.ok) issues.push(...month.issues);
  const reportingCurrency = validateCurrencyCode(
    value.reportingCurrency,
    "context.reportingCurrency",
  );
  if (!reportingCurrency.ok) issues.push(...reportingCurrency.issues);
  const generatedAt = parseIsoTimestamp(value.generatedAt, "context.generatedAt");
  if (!generatedAt.ok) issues.push(...generatedAt.issues);

  const requiredArrays = [
    "accountBalances",
    "budgetStatuses",
    "goals",
    "obligations",
    "expectedIncome",
    "recentCashFlow",
    "priorDecisions",
    "exchangeRates",
    "warnings",
  ] as const;
  for (const field of requiredArrays) {
    if (!Array.isArray(value[field])) {
      issues.push(
        makeIssue(
          "invalid-context-snapshot",
          `Snapshot field "${field}" must be an array.`,
          `context.${field}`,
        ),
      );
    }
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const accountBalances: AccountBalanceSummary[] = [];
  Array.from(value.accountBalances as readonly unknown[]).forEach((item, index) => {
    const path = `context.accountBalances[${index}]`;
    if (!isPlainObject(item)) {
      issues.push(makeIssue("invalid-account-balance", "Account balance must be an object.", path));
      return;
    }
    const accountId = validateId(item.accountId, `${path}.accountId`);
    if (!accountId.ok) issues.push(...accountId.issues);
    const currency = validateCurrencyCode(item.currency, `${path}.currency`);
    if (!currency.ok) issues.push(...currency.issues);
    const balance = validateSignedMinorUnits(
      item.balanceSignedMinorUnits,
      `${path}.balanceSignedMinorUnits`,
    );
    if (!balance.ok) issues.push(...balance.issues);
    const asOf = parseIsoDate(item.asOfDate, `${path}.asOfDate`);
    if (!asOf.ok) issues.push(...asOf.issues);
    if (
      accountId.ok &&
      currency.ok &&
      balance.ok &&
      asOf.ok
    ) {
      accountBalances.push({
        accountId: accountId.value,
        currency: currency.value.code,
        balanceSignedMinorUnits: balance.value,
        asOfDate: asOf.value,
      });
    }
  });
  accountBalances.sort((a, b) => {
    if (a.accountId !== b.accountId) return a.accountId < b.accountId ? -1 : 1;
    if (a.currency !== b.currency) return a.currency < b.currency ? -1 : 1;
    return a.asOfDate < b.asOfDate ? -1 : a.asOfDate > b.asOfDate ? 1 : 0;
  });

  const budgetStatuses: BudgetStatusSummary[] = [];
  Array.from(value.budgetStatuses as readonly unknown[]).forEach((item, index) => {
    const path = `context.budgetStatuses[${index}]`;
    if (!isPlainObject(item)) {
      issues.push(makeIssue("invalid-budget-status", "Budget status must be an object.", path));
      return;
    }
    const budgetId = validateId(item.budgetId, `${path}.budgetId`);
    if (!budgetId.ok) issues.push(...budgetId.issues);
    const monthValue = parseIsoMonth(item.month, `${path}.month`);
    if (!monthValue.ok) issues.push(...monthValue.issues);
    const currency = validateCurrencyCode(item.currency, `${path}.currency`);
    if (!currency.ok) issues.push(...currency.issues);
    const limit = validateMinorUnits(item.limitMinorUnits, `${path}.limitMinorUnits`);
    if (!limit.ok) issues.push(...limit.issues);
    else if (limit.value === "0") {
      issues.push(
        makeIssue(
          "invalid-budget-status",
          "Budget limit must be positive.",
          `${path}.limitMinorUnits`,
        ),
      );
    }
    let consumed: string | null = null;
    if (item.consumedMinorUnits === null) {
      consumed = null;
    } else {
      const parsed = validateSignedMinorUnits(
        item.consumedMinorUnits,
        `${path}.consumedMinorUnits`,
      );
      if (!parsed.ok) issues.push(...parsed.issues);
      else consumed = parsed.value;
    }
    let remaining: string | null = null;
    if (item.remainingMinorUnits === null) {
      remaining = null;
    } else {
      const parsed = validateSignedMinorUnits(
        item.remainingMinorUnits,
        `${path}.remainingMinorUnits`,
      );
      if (!parsed.ok) issues.push(...parsed.issues);
      else remaining = parsed.value;
    }
    if (typeof item.complete !== "boolean") {
      issues.push(
        makeIssue("invalid-budget-status", "complete must be a boolean.", `${path}.complete`),
      );
    }
    if (
      item.overBudget !== null &&
      typeof item.overBudget !== "boolean"
    ) {
      issues.push(
        makeIssue(
          "invalid-budget-status",
          "overBudget must be a boolean or null.",
          `${path}.overBudget`,
        ),
      );
    }
    const warnings: string[] = [];
    const itemWarnings = Array.isArray(item.warnings)
      ? Array.from(item.warnings as readonly unknown[])
      : undefined;
    if (
      itemWarnings === undefined ||
      itemWarnings.some((warning) => typeof warning !== "string")
    ) {
      issues.push(
        makeIssue(
          "invalid-budget-status",
          "warnings must be an array of strings.",
          `${path}.warnings`,
        ),
      );
    } else {
      warnings.push(...(itemWarnings as string[]));
      warnings.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    }
    if (
      budgetId.ok &&
      monthValue.ok &&
      currency.ok &&
      limit.ok &&
      typeof item.complete === "boolean" &&
      (item.overBudget === null || typeof item.overBudget === "boolean") &&
      !(item.consumedMinorUnits !== null && consumed === null) &&
      !(item.remainingMinorUnits !== null && remaining === null)
    ) {
      budgetStatuses.push({
        budgetId: budgetId.value,
        month: monthValue.value,
        currency: currency.value.code,
        limitMinorUnits: limit.value,
        consumedMinorUnits: consumed,
        remainingMinorUnits: remaining,
        overBudget: item.overBudget as boolean | null,
        complete: item.complete,
        warnings,
      });
    }
  });
  budgetStatuses.sort((a, b) => {
    if (a.month !== b.month) return a.month < b.month ? -1 : 1;
    if (a.budgetId !== b.budgetId) return a.budgetId < b.budgetId ? -1 : 1;
    return a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0;
  });

  const goals: GoalProgress[] = [];
  Array.from(value.goals as readonly unknown[]).forEach((item, index) => {
    const path = `context.goals[${index}]`;
    if (!isPlainObject(item)) {
      issues.push(makeIssue("invalid-goal-summary", "Goal summary must be an object.", path));
      return;
    }
    const goalId = validateId(item.goalId, `${path}.goalId`);
    if (!goalId.ok) issues.push(...goalId.issues);
    const currency = validateCurrencyCode(item.currency, `${path}.currency`);
    if (!currency.ok) issues.push(...currency.issues);
    const fields = [
      "startingMinorUnits",
      "contributedMinorUnits",
      "withdrawnMinorUnits",
      "progressMinorUnits",
      "targetMinorUnits",
    ] as const;
    const values: Record<string, string> = {};
    let fieldsValid = true;
    for (const field of fields) {
      const parsed = validateMinorUnits(item[field], `${path}.${field}`);
      if (!parsed.ok) {
        issues.push(...parsed.issues);
        fieldsValid = false;
      } else {
        values[field] = parsed.value;
      }
    }
    if (fieldsValid && values.targetMinorUnits === "0") {
      issues.push(
        makeIssue("invalid-goal-summary", "Goal target must be positive.", `${path}.targetMinorUnits`),
      );
      fieldsValid = false;
    }
    if (goalId.ok && currency.ok && fieldsValid) {
      goals.push({
        goalId: goalId.value,
        currency: currency.value.code,
        startingMinorUnits: values.startingMinorUnits,
        contributedMinorUnits: values.contributedMinorUnits,
        withdrawnMinorUnits: values.withdrawnMinorUnits,
        progressMinorUnits: values.progressMinorUnits,
        targetMinorUnits: values.targetMinorUnits,
      });
    }
  });
  goals.sort((a, b) =>
    a.goalId < b.goalId ? -1 : a.goalId > b.goalId ? 1 : 0,
  );

  const obligations: RecurringObligation[] = [];
  Array.from(value.obligations as readonly unknown[]).forEach((item, index) => {
    const valid = validateRecurringObligation(
      item,
      `context.obligations[${index}]`,
    );
    if (!valid.ok) issues.push(...valid.issues);
    else {
      obligations.push({
        ...valid.value,
        amount: { ...valid.value.amount },
      });
    }
  });
  obligations.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const expectedIncome: ExpectedIncome[] = [];
  Array.from(value.expectedIncome as readonly unknown[]).forEach((item, index) => {
    const valid = validateExpectedIncome(
      item,
      `context.expectedIncome[${index}]`,
    );
    if (!valid.ok) issues.push(...valid.issues);
    else {
      expectedIncome.push({
        ...valid.value,
        amount: { ...valid.value.amount },
      });
    }
  });
  expectedIncome.sort((a, b) => {
    if (a.expectedDate !== b.expectedDate) return a.expectedDate < b.expectedDate ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const recentCashFlow: CurrencyIncomeExpense[] = [];
  Array.from(value.recentCashFlow as readonly unknown[]).forEach((item, index) => {
    const path = `context.recentCashFlow[${index}]`;
    if (!isPlainObject(item)) {
      issues.push(makeIssue("invalid-cash-flow", "Cash flow summary must be an object.", path));
      return;
    }
    const currency = validateCurrencyCode(item.currency, `${path}.currency`);
    if (!currency.ok) issues.push(...currency.issues);
    const income = validateSignedMinorUnits(
      item.incomeSignedMinorUnits,
      `${path}.incomeSignedMinorUnits`,
    );
    if (!income.ok) issues.push(...income.issues);
    const netExpense = validateSignedMinorUnits(
      item.netExpenseSignedMinorUnits,
      `${path}.netExpenseSignedMinorUnits`,
    );
    if (!netExpense.ok) issues.push(...netExpense.issues);
    const net = validateSignedMinorUnits(
      item.netSignedMinorUnits,
      `${path}.netSignedMinorUnits`,
    );
    if (!net.ok) issues.push(...net.issues);
    if (currency.ok && income.ok && netExpense.ok && net.ok) {
      recentCashFlow.push({
        currency: currency.value.code,
        incomeSignedMinorUnits: income.value,
        netExpenseSignedMinorUnits: netExpense.value,
        netSignedMinorUnits: net.value,
      });
    }
  });
  recentCashFlow.sort((a, b) =>
    a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0,
  );

  const priorDecisions: DecisionReviewSummary[] = [];
  Array.from(value.priorDecisions as readonly unknown[]).forEach((item, index) => {
    const path = `context.priorDecisions[${index}]`;
    if (!isPlainObject(item)) {
      issues.push(makeIssue("invalid-prior-decision", "Prior decision summary must be an object.", path));
      return;
    }
    const reviewId = validateId(item.reviewId, `${path}.reviewId`);
    if (!reviewId.ok) issues.push(...reviewId.issues);
    const createdAt = parseIsoTimestamp(item.createdAt, `${path}.createdAt`);
    if (!createdAt.ok) issues.push(...createdAt.issues);
    validateAssessment(item.assessment, `${path}.assessment`, issues);
    const funding = validateId(item.fundingAccountId, `${path}.fundingAccountId`);
    if (!funding.ok) issues.push(...funding.issues);
    const amount = validatePositiveMoney(item.amount, `${path}.amount`);
    if (!amount.ok) issues.push(...amount.issues);
    let outcome: DecisionReviewSummary["outcome"];
    if (item.outcome !== undefined) {
      if (
        item.outcome !== "proceeded" &&
        item.outcome !== "declined" &&
        item.outcome !== "deferred"
      ) {
        issues.push(
          makeIssue(
            "invalid-prior-decision",
            "Prior decision outcome is not supported.",
            `${path}.outcome`,
          ),
        );
      } else {
        outcome = item.outcome;
      }
    }
    if (
      reviewId.ok &&
      createdAt.ok &&
      funding.ok &&
      amount.ok &&
      (item.assessment === "aligned" ||
        item.assessment === "caution" ||
        item.assessment === "conflicts-with-goal")
    ) {
      priorDecisions.push({
        reviewId: reviewId.value,
        createdAt: createdAt.value,
        assessment: item.assessment,
        fundingAccountId: funding.value,
        amount: {
          currency: amount.value.currency,
          minorUnits: amount.value.minorUnits,
        },
        ...(outcome === undefined ? {} : { outcome }),
      });
    }
  });
  priorDecisions.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.reviewId < b.reviewId ? -1 : a.reviewId > b.reviewId ? 1 : 0;
  });

  const exchangeRates: ExchangeRate[] = [];
  Array.from(value.exchangeRates as readonly unknown[]).forEach((item, index) => {
    const valid = validateExchangeRate(item, `context.exchangeRates[${index}]`);
    if (!valid.ok) issues.push(...valid.issues);
    else exchangeRates.push({ ...valid.value });
  });
  exchangeRates.sort((a, b) => {
    if (a.baseCurrency !== b.baseCurrency) return a.baseCurrency < b.baseCurrency ? -1 : 1;
    if (a.quoteCurrency !== b.quoteCurrency) return a.quoteCurrency < b.quoteCurrency ? -1 : 1;
    if (a.asOfDate !== b.asOfDate) return a.asOfDate < b.asOfDate ? -1 : 1;
    if (a.source !== b.source) return a.source < b.source ? -1 : 1;
    return a.fetchedAt < b.fetchedAt ? -1 : a.fetchedAt > b.fetchedAt ? 1 : 0;
  });

  const warnings: string[] = [];
  const topLevelWarnings = Array.isArray(value.warnings)
    ? Array.from(value.warnings as readonly unknown[])
    : undefined;
  if (
    topLevelWarnings === undefined ||
    topLevelWarnings.some((warning) => typeof warning !== "string")
  ) {
    issues.push(
      makeIssue(
        "invalid-context-snapshot",
        "warnings must be an array of strings.",
        "context.warnings",
      ),
    );
  } else {
    warnings.push(...(topLevelWarnings as string[]));
    warnings.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  if (!asOfDate.ok || !month.ok || !reportingCurrency.ok || !generatedAt.ok) {
    return { ok: false, issues: sortIssues(issues) };
  }
  return {
    ok: true,
    value: {
      schemaVersion: 1,
      asOfDate: asOfDate.value,
      month: month.value,
      reportingCurrency: reportingCurrency.value.code,
      generatedAt: generatedAt.value,
      accountBalances,
      budgetStatuses,
      goals,
      obligations,
      expectedIncome,
      recentCashFlow,
      priorDecisions,
      exchangeRates,
      warnings,
    },
  };
}

export function createDecisionReview(
  value: unknown,
): DomainResult<DecisionReview> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-review", "Decision review must be an object.", "review")],
    };
  }
  if (!isJsonSafeValue(value)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "non-json-safe",
          "Decision review must contain only JSON-safe values.",
          "review",
        ),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, "review.id");
  if (!id.ok) issues.push(...id.issues);
  const owner = validateId(value.ownerUserId, "review.ownerUserId");
  if (!owner.ok) issues.push(...owner.issues);
  const createdAt = parseIsoTimestamp(value.createdAt, "review.createdAt");
  if (!createdAt.ok) issues.push(...createdAt.issues);
  const purchase = validateProposedPurchase(
    value.proposedPurchase,
    "review.proposedPurchase",
  );
  if (!purchase.ok) issues.push(...purchase.issues);
  validateAssessment(value.assessment, "review.assessment", issues);
  const reasons = Array.isArray(value.reasons)
    ? Array.from(value.reasons as readonly unknown[])
    : undefined;
  if (
    reasons === undefined ||
    reasons.some((reason) => typeof reason !== "string")
  ) {
    issues.push(
      makeIssue(
        "invalid-review",
        "Reasons must be an array of strings.",
        "review.reasons",
      ),
    );
  }
  const context = createDecisionContextSnapshot(value.context);
  if (!context.ok) issues.push(...context.issues);
  let outcome: DecisionOutcome | undefined;
  if (value.outcome !== undefined) {
    const parsed = validateDecisionOutcome(value.outcome, "review.outcome");
    if (!parsed.ok) issues.push(...parsed.issues);
    else outcome = parsed.value;
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  if (!id.ok || !owner.ok || !createdAt.ok || !purchase.ok || !context.ok) {
    return { ok: false, issues: sortIssues(issues) };
  }
  const review: DecisionReview = {
    id: id.value,
    ownerUserId: owner.value,
    createdAt: createdAt.value,
    proposedPurchase: purchase.value,
    assessment: value.assessment as DecisionAssessment,
    reasons: [...(reasons as string[])],
    context: context.value,
    ...(outcome === undefined ? {} : { outcome }),
  };
  return { ok: true, value: review };
}

export function recordDecisionOutcome(
  review: DecisionReview,
  outcome: DecisionOutcome,
): DomainResult<DecisionReview> {
  const validOutcome = validateDecisionOutcome(outcome, "outcome");
  if (!validOutcome.ok) return validOutcome;
  return createDecisionReview({ ...review, outcome: validOutcome.value });
}
