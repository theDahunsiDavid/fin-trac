export type UserId = string;
export type WorkspaceId = string;
export type MembershipId = string;
export type FinancialAccountId = string;
export type AccountShareId = string;
export type CategoryId = string;
export type PayeeId = string;
export type LedgerEntryId = string;
export type TransferId = string;
export type ReceiptAllocationId = string;
export type CorrectionId = string;
export type SourceDocumentId = string;
export type ObservationId = string;
export type BalanceObservationId = string;
export type GoalId = string;
export type GoalMovementId = string;
export type BudgetId = string;
export type RecurringObligationId = string;
export type ExpectedIncomeId = string;
export type DecisionReviewId = string;
export type EncryptedRecordId = string;
export type MutationId = string;

export function validateId(
  value: unknown,
  path = "id",
): { ok: true; value: string } | { ok: false; issues: readonly { code: string; message: string; path?: string }[] } {
  if (typeof value !== "string" || value.trim().length === 0) {
    return {
      ok: false,
      issues: [
        { code: "invalid-id", message: "Identifier must be a non-empty string.", path },
      ],
    };
  }
  return { ok: true, value };
}

export function isNonEmptyId(value: unknown): value is string {
  return validateId(value).ok;
}
