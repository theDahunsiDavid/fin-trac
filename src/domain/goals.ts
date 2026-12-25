import { parseIsoDate, parseIsoTimestamp } from "./dates";
import { validateId } from "./ids";
import {
  bigIntToMinorUnits,
  validateCurrencyCode,
  validatePositiveMoney,
  validateMoney,
  type CurrencyCode,
  type Money,
} from "./money";
import { validateLedgerEntry, type LedgerEntry } from "./ledger";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export type GoalStatus = "active" | "completed" | "archived";

export interface Goal {
  id: string;
  ownerUserId: string;
  name: string;
  currency: CurrencyCode;
  targetAmount: Money;
  startingAmount?: Money;
  status: GoalStatus;
  createdAt: string;
  updatedAt?: string;
}

export type GoalMovementKind = "contribution" | "withdrawal";

export interface GoalMovement {
  id: string;
  goalId: string;
  ownerUserId: string;
  kind: GoalMovementKind;
  amount: Money;
  effectiveDate: string;
  recordedAt: string;
  createdBy: string;
  linkedEntryId?: string;
  linkedTransferId?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateGoal(
  value: unknown,
  path = "goal",
): DomainResult<Goal> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-goal", "Goal must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const owner = validateId(value.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  if (!isNonEmptyString(value.name)) {
    issues.push(makeIssue("invalid-goal", "Goal name must be non-empty.", `${path}.name`));
  }
  const currency = validateCurrencyCode(value.currency, `${path}.currency`);
  if (!currency.ok) issues.push(...currency.issues);

  const target = validatePositiveMoney(value.targetAmount, `${path}.targetAmount`);
  if (!target.ok) issues.push(...target.issues);
  else if (currency.ok && target.value.currency !== currency.value.code) {
    issues.push(
      makeIssue(
        "currency-mismatch",
        "Target amount currency must match the goal currency.",
        `${path}.targetAmount.currency`,
      ),
    );
  }
  if (value.startingAmount !== undefined) {
    const starting = validateMoney(value.startingAmount, `${path}.startingAmount`);
    if (!starting.ok) {
      issues.push(...starting.issues);
    } else if (currency.ok && starting.value.currency !== currency.value.code) {
      issues.push(
        makeIssue(
          "currency-mismatch",
          "Starting amount currency must match the goal currency.",
          `${path}.startingAmount.currency`,
        ),
      );
    }
  }
  if (
    value.status !== "active" &&
    value.status !== "completed" &&
    value.status !== "archived"
  ) {
    issues.push(
      makeIssue("invalid-goal", "Goal status is not supported.", `${path}.status`),
    );
  }
  const createdAt = parseIsoTimestamp(value.createdAt, `${path}.createdAt`);
  if (!createdAt.ok) issues.push(...createdAt.issues);
  if (value.updatedAt !== undefined) {
    const updatedAt = parseIsoTimestamp(value.updatedAt, `${path}.updatedAt`);
    if (!updatedAt.ok) issues.push(...updatedAt.issues);
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as Goal };
}

export function validateGoalMovement(
  value: unknown,
  path = "goalMovement",
): DomainResult<GoalMovement> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-goal-movement", "Goal movement must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const goalId = validateId(value.goalId, `${path}.goalId`);
  if (!goalId.ok) issues.push(...goalId.issues);
  const owner = validateId(value.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  if (value.kind !== "contribution" && value.kind !== "withdrawal") {
    issues.push(
      makeIssue(
        "invalid-goal-movement",
        'Goal movement kind must be "contribution" or "withdrawal".',
        `${path}.kind`,
      ),
    );
  }
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) issues.push(...amount.issues);
  const effectiveDate = parseIsoDate(value.effectiveDate, `${path}.effectiveDate`);
  if (!effectiveDate.ok) issues.push(...effectiveDate.issues);
  const recordedAt = parseIsoTimestamp(value.recordedAt, `${path}.recordedAt`);
  if (!recordedAt.ok) issues.push(...recordedAt.issues);
  const createdBy = validateId(value.createdBy, `${path}.createdBy`);
  if (!createdBy.ok) issues.push(...createdBy.issues);

  const hasEntryLink = value.linkedEntryId !== undefined;
  const hasTransferLink = value.linkedTransferId !== undefined;
  if (hasEntryLink) {
    const entryLink = validateId(value.linkedEntryId, `${path}.linkedEntryId`);
    if (!entryLink.ok) issues.push(...entryLink.issues);
  }
  if (hasTransferLink) {
    const transferLink = validateId(
      value.linkedTransferId,
      `${path}.linkedTransferId`,
    );
    if (!transferLink.ok) issues.push(...transferLink.issues);
  }
  if (hasEntryLink && hasTransferLink) {
    issues.push(
      makeIssue(
        "ambiguous-goal-link",
        "A goal movement may link to at most one entry or transfer.",
        path,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as GoalMovement };
}

export interface GoalProgress {
  readonly goalId: string;
  readonly currency: CurrencyCode;
  readonly startingMinorUnits: string;
  readonly contributedMinorUnits: string;
  readonly withdrawnMinorUnits: string;
  readonly progressMinorUnits: string;
  readonly targetMinorUnits: string;
}

export interface GoalProgressInput {
  readonly goal: Goal;
  readonly movements: readonly GoalMovement[];
  readonly entries: readonly LedgerEntry[];
}

export function computeGoalProgress(
  input: GoalProgressInput,
): DomainResult<GoalProgress> {
  const validatedGoal = validateGoal(input.goal);
  if (!validatedGoal.ok) return validatedGoal;
  const goal = validatedGoal.value;

  const issues: DomainIssue[] = [];
  const seenMovementIds = new Set<string>();
  const seenLinkKeys = new Set<string>();
  let contributed = 0n;
  let withdrawn = 0n;

  for (let index = 0; index < input.movements.length; index += 1) {
    const valid = validateGoalMovement(
      input.movements[index],
      `movements[${index}]`,
    );
    if (!valid.ok) {
      issues.push(...valid.issues);
      continue;
    }
    const movement = valid.value;
    if (seenMovementIds.has(movement.id)) {
      issues.push(
        makeIssue(
          "duplicate-movement-id",
          `Duplicate goal movement ID "${movement.id}".`,
          `movements[${index}].id`,
        ),
      );
      continue;
    }
    seenMovementIds.add(movement.id);
    if (movement.goalId !== goal.id) {
      issues.push(
        makeIssue(
          "goal-movement-mismatch",
          "Goal movement must target the provided goal.",
          `movements[${index}].goalId`,
        ),
      );
    }
    if (movement.ownerUserId !== goal.ownerUserId) {
      issues.push(
        makeIssue(
          "goal-owner-mismatch",
          "Goal movement owner must match the goal owner.",
          `movements[${index}].ownerUserId`,
        ),
      );
    }
    if (movement.amount.currency !== goal.currency) {
      issues.push(
        makeIssue(
          "currency-mismatch",
          "Goal movement currency must match the goal currency.",
          `movements[${index}].amount.currency`,
        ),
      );
    }
    if (movement.linkedEntryId !== undefined) {
      const entry = input.entries.find(
        (candidate) => candidate.id === movement.linkedEntryId,
      );
      if (!entry) {
        issues.push(
          makeIssue(
            "missing-goal-link",
            "Linked goal movement entry does not exist.",
            `movements[${index}].linkedEntryId`,
          ),
        );
      } else if (entry.kind === "transfer") {
        issues.push(
          makeIssue(
            "transfer-leg-goal-link",
            "Goal movements must link to a transfer group, not an individual transfer leg.",
            `movements[${index}].linkedEntryId`,
          ),
        );
      }
    }
    if (movement.linkedTransferId !== undefined) {
      const transferId = movement.linkedTransferId;
      const legs = input.entries.filter(
        (entry) => entry.kind === "transfer" && entry.transferId === transferId,
      );
      if (legs.length === 0) {
        issues.push(
          makeIssue(
            "missing-goal-transfer",
            `Linked transfer group "${transferId}" does not exist.`,
            `movements[${index}].linkedTransferId`,
          ),
        );
      } else if (legs.length !== 2) {
        issues.push(
          makeIssue(
            "invalid-goal-transfer-group",
            `Linked transfer group "${transferId}" must have exactly two coherent legs.`,
            `movements[${index}].linkedTransferId`,
          ),
        );
      } else {
        const source = legs.find((leg) => leg.transferLeg === "source");
        const destination = legs.find((leg) => leg.transferLeg === "destination");
        const groupCoherent =
          source !== undefined &&
          destination !== undefined &&
          source.id !== destination.id &&
          source.direction === "outflow" &&
          destination.direction === "inflow" &&
          source.accountId !== destination.accountId &&
          validateLedgerEntry(source).ok &&
          validateLedgerEntry(destination).ok;
        if (!groupCoherent) {
          issues.push(
            makeIssue(
              "invalid-goal-transfer-group",
              `Linked transfer group "${transferId}" must have one source outflow and one destination inflow leg.`,
              `movements[${index}].linkedTransferId`,
            ),
          );
        }
      }
    }
    const linkKey =
      movement.linkedEntryId !== undefined
        ? `entry:${movement.linkedEntryId}`
        : movement.linkedTransferId !== undefined
          ? `transfer:${movement.linkedTransferId}`
          : undefined;
    if (linkKey !== undefined) {
      if (seenLinkKeys.has(linkKey)) {
        issues.push(
          makeIssue(
            "duplicate-goal-link",
            "Each linked entry or transfer may be counted at most once per goal.",
            `movements[${index}]`,
          ),
        );
      }
      seenLinkKeys.add(linkKey);
    }
    const amount = BigInt(movement.amount.minorUnits);
    if (movement.kind === "contribution") contributed += amount;
    else withdrawn += amount;
  }

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const starting =
    goal.startingAmount === undefined
      ? 0n
      : BigInt(goal.startingAmount.minorUnits);
  const target = BigInt(goal.targetAmount.minorUnits);
  if (withdrawn > starting + contributed) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "goal-over-withdrawn",
          "Goal withdrawals cannot exceed the starting amount plus contributions.",
          "movements",
        ),
      ],
    };
  }
  const progress = starting + contributed - withdrawn;
  const startingUnits = bigIntToMinorUnits(starting);
  const contributedUnits = bigIntToMinorUnits(contributed);
  const withdrawnUnits = bigIntToMinorUnits(withdrawn);
  const progressUnits = bigIntToMinorUnits(progress);
  if (!startingUnits.ok) return startingUnits;
  if (!contributedUnits.ok) return contributedUnits;
  if (!withdrawnUnits.ok) return withdrawnUnits;
  if (!progressUnits.ok) return progressUnits;
  return {
    ok: true,
    value: {
      goalId: goal.id,
      currency: goal.currency,
      startingMinorUnits: startingUnits.value,
      contributedMinorUnits: contributedUnits.value,
      withdrawnMinorUnits: withdrawnUnits.value,
      progressMinorUnits: progressUnits.value,
      targetMinorUnits: target.toString(),
    },
  };
}
