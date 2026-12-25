import { parseIsoDate, parseIsoTimestamp } from "./dates";
import { validateId } from "./ids";
import {
  bigIntToSignedMinorUnits,
  signedMinorUnitsToBigInt,
  validateCurrencyCode,
  validateSignedMinorUnits,
  type CurrencyCode,
  type SignedMinorUnits,
} from "./money";
import { projectLedger, type ProjectionInput } from "./projections";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export interface BalanceObservation {
  id: string;
  accountId: string;
  ownerUserId: string;
  currency: CurrencyCode;
  balanceMinorUnits: SignedMinorUnits;
  asOf: string;
  observedAt: string;
  sourceDocumentId?: string;
}

export function validateBalanceObservation(
  value: unknown,
  path = "balanceObservation",
): DomainResult<BalanceObservation> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "invalid-balance-observation",
          "Balance observation must be an object.",
          path,
        ),
      ],
    };
  }
  const record = value as Record<string, unknown>;
  const issues: DomainIssue[] = [];
  const id = validateId(record.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const accountId = validateId(record.accountId, `${path}.accountId`);
  if (!accountId.ok) issues.push(...accountId.issues);
  const owner = validateId(record.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  const currency = validateCurrencyCode(record.currency, `${path}.currency`);
  if (!currency.ok) issues.push(...currency.issues);
  const balance = validateSignedMinorUnits(
    record.balanceMinorUnits,
    `${path}.balanceMinorUnits`,
  );
  if (!balance.ok) issues.push(...balance.issues);
  const asOf = parseIsoDate(record.asOf, `${path}.asOf`);
  if (!asOf.ok) issues.push(...asOf.issues);
  const observedAt = parseIsoTimestamp(record.observedAt, `${path}.observedAt`);
  if (!observedAt.ok) issues.push(...observedAt.issues);
  if (record.sourceDocumentId !== undefined) {
    const source = validateId(record.sourceDocumentId, `${path}.sourceDocumentId`);
    if (!source.ok) issues.push(...source.issues);
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as BalanceObservation };
}

export interface BalanceComparison {
  readonly observationId: string;
  readonly accountId: string;
  readonly currency: CurrencyCode;
  readonly asOf: string;
  readonly observedSignedMinorUnits: SignedMinorUnits;
  readonly projectedSignedMinorUnits: SignedMinorUnits;
  readonly driftSignedMinorUnits: SignedMinorUnits;
  readonly status: "exact" | "drift";
}

export type BalanceComparisonInput = Omit<ProjectionInput, "throughDate">;

export function compareBalanceObservation(
  observation: BalanceObservation,
  input: BalanceComparisonInput,
): DomainResult<BalanceComparison> {
  const validObservation = validateBalanceObservation(observation);
  if (!validObservation.ok) return validObservation;
  const valid = validObservation.value;
  const account = input.accounts.find((candidate) => candidate.id === valid.accountId);
  if (!account) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "missing-account",
          `Balance observation account "${valid.accountId}" does not exist.`,
          "observation.accountId",
        ),
      ],
    };
  }
  if (account.currency !== valid.currency) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "currency-mismatch",
          "Balance observation currency must match the account currency.",
          "observation.currency",
        ),
      ],
    };
  }
  const observed = signedMinorUnitsToBigInt(valid.balanceMinorUnits);
  if (!observed.ok) return observed;
  const projection = projectLedger({ ...input, throughDate: valid.asOf });
  if (!projection.ok) return projection;
  const projectedAccount = projection.value.accounts.find(
    (candidate) => candidate.accountId === valid.accountId,
  );
  if (!projectedAccount) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "missing-account",
          `Balance observation account "${valid.accountId}" is missing from projection.`,
          "observation.accountId",
        ),
      ],
    };
  }
  const projected = signedMinorUnitsToBigInt(
    projectedAccount.balanceSignedMinorUnits,
  );
  if (!projected.ok) return projected;
  const drift = observed.value - projected.value;
  return {
    ok: true,
    value: {
      observationId: valid.id,
      accountId: valid.accountId,
      currency: valid.currency,
      asOf: valid.asOf,
      observedSignedMinorUnits: valid.balanceMinorUnits,
      projectedSignedMinorUnits: projectedAccount.balanceSignedMinorUnits,
      driftSignedMinorUnits: bigIntToSignedMinorUnits(drift),
      status: drift === 0n ? "exact" : "drift",
    },
  };
}
