import { parseIsoDate, parseIsoTimestamp, type IsoDate, type IsoTimestamp } from "./dates";
import { validateId, type CategoryId, type LedgerEntryId, type PayeeId, type ReceiptAllocationId, type TransferId } from "./ids";
import {
  validatePositiveMoney,
  type Direction,
  type Money,
} from "./money";
import type { Category, FinancialAccount, Payee } from "./ownership";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export type EntryKind = "income" | "expense" | "refund" | "transfer";
export type TransferLeg = "source" | "destination";

export type EntryProvenance =
  | { kind: "manual" }
  | {
      kind: "import";
      sourceDocumentId: string;
      observationId: string;
      sourceRecordId: string;
      provider: string;
      externalTransactionId: string;
    }
  | {
      kind: "legacy-backup";
      sourceDocumentId: string;
      legacyTransactionId: string;
      legacyCategoryName: string;
      legacyCategoryId?: string;
      legacyType: "credit" | "debit";
      legacyDate: string;
      legacyCreatedAt: string;
      legacyUpdatedAt: string;
      rawRecord: Record<string, unknown>;
    };

export interface LedgerEntry {
  id: LedgerEntryId;
  accountId: string;
  kind: EntryKind;
  direction: Direction;
  amount: Money;
  effectiveDate: IsoDate;
  occurredAt?: IsoTimestamp;
  postingDate?: IsoDate;
  timezone?: string;
  description: string;
  categoryId?: CategoryId;
  payeeId?: PayeeId;
  tags?: string[];
  recordedAt: IsoTimestamp;
  createdBy: string;
  provenance: EntryProvenance;
  transferId?: TransferId;
  transferLeg?: TransferLeg;
  refundOfEntryId?: LedgerEntryId;
  linkedTransferId?: TransferId;
}

export interface ReceiptAllocation {
  id: ReceiptAllocationId;
  entryId: LedgerEntryId;
  categoryId: CategoryId;
  amount: Money;
  description?: string;
  tags?: string[];
}

export interface EntryReplacement {
  amount: Money;
  effectiveDate: IsoDate;
  occurredAt?: IsoTimestamp;
  postingDate?: IsoDate;
  timezone?: string;
  description: string;
  categoryId?: CategoryId;
  payeeId?: PayeeId;
  tags?: string[];
  allocations?: ReceiptAllocation[];
}

interface EntryCorrectionBase {
  id: string;
  targetEntryId: LedgerEntryId;
  supersedes?: string;
  recordedAt: IsoTimestamp;
  createdBy: string;
}

export type EntryCorrection =
  | (EntryCorrectionBase & { kind: "replace"; replacement: EntryReplacement })
  | (EntryCorrectionBase & { kind: "reverse"; reason?: string });

export interface EffectiveEntry {
  readonly id: LedgerEntryId;
  readonly accountId: string;
  readonly kind: EntryKind;
  readonly direction: Direction;
  readonly amount: Money;
  readonly reversed: boolean;
  readonly effectiveDate: IsoDate;
  readonly occurredAt?: IsoTimestamp;
  readonly postingDate?: IsoDate;
  readonly timezone?: string;
  readonly description: string;
  readonly categoryId?: CategoryId;
  readonly payeeId?: PayeeId;
  readonly tags?: readonly string[];
  /**
   * `undefined` means the entry is not replaced, so original allocations for
   * its ID apply. An array (including empty) is the complete replacement set
   * supplied by a replace correction or a reversal.
   */
  readonly allocations: readonly ReceiptAllocation[] | undefined;
  readonly transferId?: TransferId;
  readonly transferLeg?: TransferLeg;
  readonly refundOfEntryId?: LedgerEntryId;
  readonly linkedTransferId?: TransferId;
  readonly sourceEntry: LedgerEntry;
}

export interface FoldedLedger {
  readonly entries: readonly EffectiveEntry[];
  readonly allocations: readonly ReceiptAllocation[];
}

export interface LedgerValidationContext {
  readonly accounts: readonly FinancialAccount[];
  readonly categories?: readonly Category[];
  readonly payees?: readonly Payee[];
}

export interface FoldLedgerInput {
  readonly entries: readonly LedgerEntry[];
  readonly corrections?: readonly EntryCorrection[];
  readonly allocations?: readonly ReceiptAllocation[];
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

function cloneAllocation(allocation: ReceiptAllocation): ReceiptAllocation {
  return {
    id: allocation.id,
    entryId: allocation.entryId,
    categoryId: allocation.categoryId,
    amount: { ...allocation.amount },
    ...(allocation.description === undefined
      ? {}
      : { description: allocation.description }),
    ...(allocation.tags === undefined ? {} : { tags: [...allocation.tags] }),
  };
}

function cloneEntry(entry: LedgerEntry): LedgerEntry {
  return clonePlain(entry);
}

function validateIdValue(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  const id = validateId(value, path);
  if (!id.ok) issues.push(...id.issues);
}

function validateTagsValue(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push(makeIssue("invalid-tags", "Tags must be an array of strings.", path));
    return;
  }
  value.forEach((tag, index) => {
    if (typeof tag !== "string") {
      issues.push(
        makeIssue("invalid-tags", "Tags must be strings.", `${path}[${index}]`),
      );
    }
  });
}

function validateOptionalDateValue(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (value === undefined) return;
  const parsed = parseIsoDate(value, path);
  if (!parsed.ok) issues.push(...parsed.issues);
}

function validateOptionalTimestampValue(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (value === undefined) return;
  const parsed = parseIsoTimestamp(value, path);
  if (!parsed.ok) issues.push(...parsed.issues);
}

function validateProvenance(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (!isPlainObject(value)) {
    issues.push(
      makeIssue("invalid-provenance", "Provenance must be an object.", path),
    );
    return;
  }
  if (value.kind === "manual") return;
  if (value.kind === "import") {
    validateIdValue(value.sourceDocumentId, `${path}.sourceDocumentId`, issues);
    validateIdValue(value.observationId, `${path}.observationId`, issues);
    if (!isNonEmptyString(value.sourceRecordId)) {
      issues.push(
        makeIssue(
          "invalid-provenance",
          "Import provenance sourceRecordId must be non-empty.",
          `${path}.sourceRecordId`,
        ),
      );
    }
    if (!isNonEmptyString(value.provider)) {
      issues.push(
        makeIssue(
          "invalid-provenance",
          "Import provenance provider must be non-empty.",
          `${path}.provider`,
        ),
      );
    }
    if (!isNonEmptyString(value.externalTransactionId)) {
      issues.push(
        makeIssue(
          "invalid-provenance",
          "Import provenance externalTransactionId must be non-empty.",
          `${path}.externalTransactionId`,
        ),
      );
    }
    return;
  }
  if (value.kind === "legacy-backup") {
    validateIdValue(value.sourceDocumentId, `${path}.sourceDocumentId`, issues);
    if (!isNonEmptyString(value.legacyTransactionId)) {
      issues.push(
        makeIssue(
          "invalid-provenance",
          "Legacy transaction ID must be non-empty.",
          `${path}.legacyTransactionId`,
        ),
      );
    }
    if (!isNonEmptyString(value.legacyCategoryName)) {
      issues.push(
        makeIssue(
          "invalid-provenance",
          "Legacy category name must be non-empty.",
          `${path}.legacyCategoryName`,
        ),
      );
    }
    if (
      value.legacyCategoryId !== undefined &&
      !isNonEmptyString(value.legacyCategoryId)
    ) {
      issues.push(
        makeIssue(
          "invalid-provenance",
          "Legacy category ID must be non-empty when present.",
          `${path}.legacyCategoryId`,
        ),
      );
    }
    if (value.legacyType !== "credit" && value.legacyType !== "debit") {
      issues.push(
        makeIssue(
          "invalid-provenance",
          'Legacy type must be "credit" or "debit".',
          `${path}.legacyType`,
        ),
      );
    }
    for (const field of ["legacyDate", "legacyCreatedAt", "legacyUpdatedAt"] as const) {
      if (!isNonEmptyString(value[field])) {
        issues.push(
          makeIssue(
            "invalid-provenance",
            `Legacy ${field} must be non-empty.`,
            `${path}.${field}`,
          ),
        );
      }
    }
    if (!isPlainObject(value.rawRecord)) {
      issues.push(
        makeIssue(
          "invalid-provenance",
          "Legacy raw record must be an object.",
          `${path}.rawRecord`,
        ),
      );
    }
    return;
  }
  issues.push(
    makeIssue(
      "invalid-provenance",
      "Provenance kind is not supported.",
      `${path}.kind`,
    ),
  );
}

function validateAllocationShape(
  value: unknown,
  path: string,
): DomainResult<ReceiptAllocation> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-allocation", "Allocation must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdValue(value.id, `${path}.id`, issues);
  validateIdValue(value.entryId, `${path}.entryId`, issues);
  validateIdValue(value.categoryId, `${path}.categoryId`, issues);
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) issues.push(...amount.issues);
  if (value.description !== undefined && typeof value.description !== "string") {
    issues.push(
      makeIssue(
        "invalid-allocation",
        "Allocation description must be a string when present.",
        `${path}.description`,
      ),
    );
  }
  validateTagsValue(value.tags, `${path}.tags`, issues);
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: cloneAllocation(value as unknown as ReceiptAllocation) };
}

export function validateLedgerEntry(
  value: unknown,
  path = "entry",
): DomainResult<LedgerEntry> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-entry", "Ledger entry must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdValue(value.id, `${path}.id`, issues);
  if (!isNonEmptyString(value.accountId)) {
    issues.push(
      makeIssue(
        "invalid-entry",
        "Entry accountId must be non-empty.",
        `${path}.accountId`,
      ),
    );
  }
  if (
    value.kind !== "income" &&
    value.kind !== "expense" &&
    value.kind !== "refund" &&
    value.kind !== "transfer"
  ) {
    issues.push(
      makeIssue("invalid-entry", "Entry kind is not supported.", `${path}.kind`),
    );
  }
  if (value.direction !== "inflow" && value.direction !== "outflow") {
    issues.push(
      makeIssue(
        "invalid-entry",
        'Entry direction must be "inflow" or "outflow".',
        `${path}.direction`,
      ),
    );
  }
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) issues.push(...amount.issues);
  const effectiveDate = parseIsoDate(
    value.effectiveDate,
    `${path}.effectiveDate`,
  );
  if (!effectiveDate.ok) issues.push(...effectiveDate.issues);
  validateOptionalTimestampValue(value.occurredAt, `${path}.occurredAt`, issues);
  validateOptionalDateValue(value.postingDate, `${path}.postingDate`, issues);
  if (value.timezone !== undefined && !isNonEmptyString(value.timezone)) {
    issues.push(
      makeIssue(
        "invalid-entry",
        "Entry timezone must be a non-empty string when present.",
        `${path}.timezone`,
      ),
    );
  }
  if (typeof value.description !== "string") {
    issues.push(
      makeIssue(
        "invalid-entry",
        "Entry description must be a string.",
        `${path}.description`,
      ),
    );
  }
  if (value.categoryId !== undefined) {
    validateIdValue(value.categoryId, `${path}.categoryId`, issues);
  }
  if (value.payeeId !== undefined) {
    validateIdValue(value.payeeId, `${path}.payeeId`, issues);
  }
  validateTagsValue(value.tags, `${path}.tags`, issues);
  validateOptionalTimestampValue(value.recordedAt, `${path}.recordedAt`, issues);
  validateIdValue(value.createdBy, `${path}.createdBy`, issues);
  validateProvenance(value.provenance, `${path}.provenance`, issues);

  if (value.transferId !== undefined) {
    validateIdValue(value.transferId, `${path}.transferId`, issues);
  }
  if (
    value.transferLeg !== undefined &&
    value.transferLeg !== "source" &&
    value.transferLeg !== "destination"
  ) {
    issues.push(
      makeIssue(
        "invalid-entry",
        'Entry transferLeg must be "source" or "destination".',
        `${path}.transferLeg`,
      ),
    );
  }
  if (value.refundOfEntryId !== undefined) {
    validateIdValue(value.refundOfEntryId, `${path}.refundOfEntryId`, issues);
  }
  if (value.linkedTransferId !== undefined) {
    validateIdValue(value.linkedTransferId, `${path}.linkedTransferId`, issues);
  }

  if (value.kind === "income" && value.direction !== "inflow") {
    issues.push(
      makeIssue(
        "invalid-entry-direction",
        "Income entries must be inflows.",
        `${path}.direction`,
      ),
    );
  }
  if (value.kind === "expense" && value.direction !== "outflow") {
    issues.push(
      makeIssue(
        "invalid-entry-direction",
        "Expense entries must be outflows.",
        `${path}.direction`,
      ),
    );
  }
  if (value.kind === "refund") {
    if (value.direction !== "inflow") {
      issues.push(
        makeIssue(
          "invalid-entry-direction",
          "Refund entries must be inflows.",
          `${path}.direction`,
        ),
      );
    }
    if (value.refundOfEntryId === undefined) {
      issues.push(
        makeIssue(
          "invalid-refund",
          "Refund entries must reference the original expense entry.",
          `${path}.refundOfEntryId`,
        ),
      );
    }
  } else if (value.refundOfEntryId !== undefined) {
    issues.push(
      makeIssue(
        "invalid-refund",
        "Only refund entries may carry refundOfEntryId.",
        `${path}.refundOfEntryId`,
      ),
    );
  }

  const hasTransferId = value.transferId !== undefined;
  const hasTransferLeg = value.transferLeg !== undefined;
  if (value.kind === "transfer") {
    if (!hasTransferId || !hasTransferLeg) {
      issues.push(
        makeIssue(
          "invalid-transfer-leg",
          "Transfer entries must carry both transferId and transferLeg.",
          path,
        ),
      );
    }
    if (value.transferLeg === "source" && value.direction !== "outflow") {
      issues.push(
        makeIssue(
          "invalid-transfer-leg",
          "Source transfer legs must be outflows.",
          `${path}.direction`,
        ),
      );
    }
    if (value.transferLeg === "destination" && value.direction !== "inflow") {
      issues.push(
        makeIssue(
          "invalid-transfer-leg",
          "Destination transfer legs must be inflows.",
          `${path}.direction`,
        ),
      );
    }
    if (value.linkedTransferId !== undefined) {
      issues.push(
        makeIssue(
          "invalid-entry",
          "Transfer legs cannot carry linkedTransferId.",
          `${path}.linkedTransferId`,
        ),
      );
    }
  } else {
    if (hasTransferId || hasTransferLeg) {
      issues.push(
        makeIssue(
          "invalid-transfer-leg",
          "Only transfer entries may carry transferId or transferLeg.",
          path,
        ),
      );
    }
    if (value.linkedTransferId !== undefined) {
      if (value.kind !== "expense" || value.direction !== "outflow") {
        issues.push(
          makeIssue(
            "invalid-linked-transfer",
            "linkedTransferId is only valid on separate expense fee entries.",
            `${path}.linkedTransferId`,
          ),
        );
      }
    }
  }

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: cloneEntry(value as unknown as LedgerEntry) };
}

function validateEntryCollection(
  entries: readonly LedgerEntry[],
): DomainResult<LedgerEntry[]> {
  const issues: DomainIssue[] = [];
  const seen = new Set<string>();
  const validated: LedgerEntry[] = [];
  entries.forEach((entry, index) => {
    const valid = validateLedgerEntry(entry, `entries[${index}]`);
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (seen.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-entry-id",
          `Duplicate entry ID "${valid.value.id}".`,
          `entries[${index}].id`,
        ),
      );
      return;
    }
    seen.add(valid.value.id);
    validated.push(valid.value);
  });
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: validated };
}

function validateReplacement(
  value: unknown,
  target: LedgerEntry,
  path: string,
): DomainResult<EntryReplacement> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "invalid-replacement",
          "Replacement must be an object.",
          path,
        ),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) {
    issues.push(...amount.issues);
  } else if (amount.value.currency !== target.amount.currency) {
    issues.push(
      makeIssue(
        "currency-mismatch",
        "Replacement amount currency must match the target entry currency.",
        `${path}.amount.currency`,
      ),
    );
  }
  const effectiveDate = parseIsoDate(
    value.effectiveDate,
    `${path}.effectiveDate`,
  );
  if (!effectiveDate.ok) issues.push(...effectiveDate.issues);
  validateOptionalTimestampValue(value.occurredAt, `${path}.occurredAt`, issues);
  validateOptionalDateValue(value.postingDate, `${path}.postingDate`, issues);
  if (value.timezone !== undefined && !isNonEmptyString(value.timezone)) {
    issues.push(
      makeIssue(
        "invalid-replacement",
        "Replacement timezone must be a non-empty string when present.",
        `${path}.timezone`,
      ),
    );
  }
  if (typeof value.description !== "string") {
    issues.push(
      makeIssue(
        "invalid-replacement",
        "Replacement description must be a string.",
        `${path}.description`,
      ),
    );
  }
  if (value.categoryId !== undefined) {
    validateIdValue(value.categoryId, `${path}.categoryId`, issues);
  }
  if (value.payeeId !== undefined) {
    validateIdValue(value.payeeId, `${path}.payeeId`, issues);
  }
  validateTagsValue(value.tags, `${path}.tags`, issues);

  if (value.allocations !== undefined) {
    if (!Array.isArray(value.allocations)) {
      issues.push(
        makeIssue(
          "invalid-allocation",
          "Replacement allocations must be an array.",
          `${path}.allocations`,
        ),
      );
    } else {
      const seenAllocationIds = new Set<string>();
      value.allocations.forEach((allocation, index) => {
        const validated = validateAllocationShape(
          allocation,
          `${path}.allocations[${index}]`,
        );
        if (!validated.ok) {
          issues.push(...validated.issues);
          return;
        }
        if (validated.value.entryId !== target.id) {
          issues.push(
            makeIssue(
              "invalid-allocation",
              "Replacement allocations must target the replaced entry.",
              `${path}.allocations[${index}].entryId`,
            ),
          );
        }
        if (validated.value.amount.currency !== target.amount.currency) {
          issues.push(
            makeIssue(
              "currency-mismatch",
              "Allocation currency must match the target entry currency.",
              `${path}.allocations[${index}].amount.currency`,
            ),
          );
        }
        if (seenAllocationIds.has(validated.value.id)) {
          issues.push(
            makeIssue(
              "duplicate-allocation-id",
              `Duplicate allocation ID "${validated.value.id}".`,
              `${path}.allocations[${index}].id`,
            ),
          );
        }
        seenAllocationIds.add(validated.value.id);
      });
    }
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: clonePlain(value as unknown as EntryReplacement) };
}

function validateCorrectionShape(
  value: unknown,
  path: string,
): DomainResult<EntryCorrection> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-correction", "Correction must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdValue(value.id, `${path}.id`, issues);
  validateIdValue(value.targetEntryId, `${path}.targetEntryId`, issues);
  if (value.supersedes !== undefined) {
    validateIdValue(value.supersedes, `${path}.supersedes`, issues);
  }
  const recordedAt = parseIsoTimestamp(value.recordedAt, `${path}.recordedAt`);
  if (!recordedAt.ok) issues.push(...recordedAt.issues);
  validateIdValue(value.createdBy, `${path}.createdBy`, issues);
  if (value.kind !== "replace" && value.kind !== "reverse") {
    issues.push(
      makeIssue(
        "invalid-correction",
        'Correction kind must be "replace" or "reverse".',
        `${path}.kind`,
      ),
    );
  } else if (value.kind === "reverse" && value.reason !== undefined && typeof value.reason !== "string") {
    issues.push(
      makeIssue(
        "invalid-correction",
        "Reversal reason must be a string when present.",
        `${path}.reason`,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as EntryCorrection };
}

function effectiveFieldsFromEntry(entry: LedgerEntry): EffectiveEntry {
  return {
    id: entry.id,
    accountId: entry.accountId,
    kind: entry.kind,
    direction: entry.direction,
    amount: { currency: entry.amount.currency, minorUnits: entry.amount.minorUnits },
    reversed: false,
    effectiveDate: entry.effectiveDate,
    ...(entry.occurredAt === undefined ? {} : { occurredAt: entry.occurredAt }),
    ...(entry.postingDate === undefined ? {} : { postingDate: entry.postingDate }),
    ...(entry.timezone === undefined ? {} : { timezone: entry.timezone }),
    description: entry.description,
    ...(entry.categoryId === undefined ? {} : { categoryId: entry.categoryId }),
    ...(entry.payeeId === undefined ? {} : { payeeId: entry.payeeId }),
    ...(entry.tags === undefined ? {} : { tags: [...entry.tags] }),
    allocations: undefined,
    ...(entry.transferId === undefined ? {} : { transferId: entry.transferId }),
    ...(entry.transferLeg === undefined ? {} : { transferLeg: entry.transferLeg }),
    ...(entry.refundOfEntryId === undefined
      ? {}
      : { refundOfEntryId: entry.refundOfEntryId }),
    ...(entry.linkedTransferId === undefined
      ? {}
      : { linkedTransferId: entry.linkedTransferId }),
    sourceEntry: entry,
  };
}

export function foldEntryCorrections(
  entries: readonly LedgerEntry[],
  corrections: readonly EntryCorrection[] = [],
): DomainResult<EffectiveEntry[]> {
  const validatedEntries = validateEntryCollection(entries);
  if (!validatedEntries.ok) return validatedEntries;
  const entriesById = new Map(validatedEntries.value.map((entry) => [entry.id, entry]));
  const issues: DomainIssue[] = [];

  const correctionsById = new Map<string, EntryCorrection>();
  const validatedCorrections: EntryCorrection[] = [];
  corrections.forEach((correction, index) => {
    const valid = validateCorrectionShape(correction, `corrections[${index}]`);
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (correctionsById.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-correction-id",
          `Duplicate correction ID "${valid.value.id}".`,
          `corrections[${index}].id`,
        ),
      );
      return;
    }
    correctionsById.set(valid.value.id, valid.value);
    validatedCorrections.push(valid.value);
  });
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const replacementsByCorrectionId = new Map<string, EntryReplacement>();
  validatedCorrections.forEach((correction, index) => {
    const path = `corrections[${index}]`;
    const target = entriesById.get(correction.targetEntryId);
    if (!target) {
      issues.push(
        makeIssue(
          "missing-correction-target",
          `Correction target "${correction.targetEntryId}" does not exist.`,
          `${path}.targetEntryId`,
        ),
      );
      return;
    }
    if (target.kind === "transfer") {
      issues.push(
        makeIssue(
          "transfer-group-correction-required",
          "Transfer leg corrections must target the transfer group.",
          `${path}.targetEntryId`,
        ),
      );
    }
    if (correction.supersedes !== undefined) {
      const superseded = correctionsById.get(correction.supersedes);
      if (!superseded) {
        issues.push(
          makeIssue(
            "missing-superseded-correction",
            `Superseded correction "${correction.supersedes}" does not exist.`,
            `${path}.supersedes`,
          ),
        );
      } else if (superseded.targetEntryId !== correction.targetEntryId) {
        issues.push(
          makeIssue(
            "correction-target-mismatch",
            "A correction can only supersede a correction for the same target.",
            `${path}.supersedes`,
          ),
        );
      }
    }
    if (correction.kind === "replace") {
      const replacement = validateReplacement(
        correction.replacement,
        target,
        `${path}.replacement`,
      );
      if (!replacement.ok) issues.push(...replacement.issues);
      else replacementsByCorrectionId.set(correction.id, replacement.value);
    }
  });
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  // Detect cycles in the supersedes graph.
  const visited = new Set<string>();
  const inStack = new Set<string>();
  let hasCycle = false;
  const visit = (correctionId: string): void => {
    if (inStack.has(correctionId)) {
      hasCycle = true;
      return;
    }
    if (visited.has(correctionId)) return;
    visited.add(correctionId);
    inStack.add(correctionId);
    const correction = correctionsById.get(correctionId);
    if (correction?.supersedes !== undefined) {
      visit(correction.supersedes);
    }
    inStack.delete(correctionId);
  };
  for (const correction of validatedCorrections) visit(correction.id);
  if (hasCycle) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "correction-cycle",
          "Correction supersedes chains must be acyclic.",
          "corrections",
        ),
      ],
    };
  }

  const supersededIds = new Set<string>();
  for (const correction of validatedCorrections) {
    if (correction.supersedes !== undefined) supersededIds.add(correction.supersedes);
  }
  const headsByTarget = new Map<string, EntryCorrection[]>();
  for (const correction of validatedCorrections) {
    if (supersededIds.has(correction.id)) continue;
    const list = headsByTarget.get(correction.targetEntryId) ?? [];
    list.push(correction);
    headsByTarget.set(correction.targetEntryId, list);
  }

  const effective: EffectiveEntry[] = [];
  for (const entry of validatedEntries.value) {
    const heads = headsByTarget.get(entry.id) ?? [];
    if (heads.length > 1) {
      issues.push(
        makeIssue(
          "conflicting-corrections",
          `Entry "${entry.id}" has multiple active correction heads.`,
          `entries.${entry.id}`,
        ),
      );
      continue;
    }
    const head = heads[0];
    if (!head) {
      effective.push(effectiveFieldsFromEntry(entry));
      continue;
    }
    if (head.kind === "reverse") {
      effective.push({
        ...effectiveFieldsFromEntry(entry),
        amount: { currency: entry.amount.currency, minorUnits: "0" },
        reversed: true,
        allocations: [],
      });
      continue;
    }
    const replacement = replacementsByCorrectionId.get(head.id);
    if (!replacement) {
      issues.push(
        makeIssue(
          "invalid-correction",
          "Replacement correction payload could not be resolved.",
          `corrections.${head.id}`,
        ),
      );
      continue;
    }
    effective.push({
      id: entry.id,
      accountId: entry.accountId,
      kind: entry.kind,
      direction: entry.direction,
      amount: {
        currency: replacement.amount.currency,
        minorUnits: replacement.amount.minorUnits,
      },
      reversed: false,
      effectiveDate: replacement.effectiveDate,
      ...(replacement.occurredAt === undefined
        ? {}
        : { occurredAt: replacement.occurredAt }),
      ...(replacement.postingDate === undefined
        ? {}
        : { postingDate: replacement.postingDate }),
      ...(replacement.timezone === undefined
        ? {}
        : { timezone: replacement.timezone }),
      description: replacement.description,
      ...(replacement.categoryId === undefined
        ? {}
        : { categoryId: replacement.categoryId }),
      ...(replacement.payeeId === undefined
        ? {}
        : { payeeId: replacement.payeeId }),
      ...(replacement.tags === undefined ? {} : { tags: [...replacement.tags] }),
      allocations:
        replacement.allocations === undefined
          ? []
          : replacement.allocations.map(cloneAllocation),
      ...(entry.transferId === undefined
        ? {}
        : { transferId: entry.transferId }),
      ...(entry.transferLeg === undefined
        ? {}
        : { transferLeg: entry.transferLeg }),
      ...(entry.refundOfEntryId === undefined
        ? {}
        : { refundOfEntryId: entry.refundOfEntryId }),
      ...(entry.linkedTransferId === undefined
        ? {}
        : { linkedTransferId: entry.linkedTransferId }),
      sourceEntry: entry,
    });
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  effective.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ok: true, value: effective };
}

function resolveEffectiveAllocations(
  entries: readonly EffectiveEntry[],
  originalAllocations: readonly ReceiptAllocation[],
  issues: DomainIssue[],
): ReceiptAllocation[] {
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const validatedOriginals: ReceiptAllocation[] = [];
  originalAllocations.forEach((allocation, index) => {
    const valid = validateAllocationShape(allocation, `allocations[${index}]`);
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    const target = entriesById.get(valid.value.entryId);
    if (!target) {
      issues.push(
        makeIssue(
          "missing-allocation-target",
          `Allocation target "${valid.value.entryId}" does not exist.`,
          `allocations[${index}].entryId`,
        ),
      );
      return;
    }
    if (target.kind !== "expense" && target.kind !== "refund") {
      issues.push(
        makeIssue(
          "invalid-allocation-target",
          "Allocations can only target expense or refund entries.",
          `allocations[${index}].entryId`,
        ),
      );
      return;
    }
    if (target.reversed) {
      issues.push(
        makeIssue(
          "invalid-allocation-target",
          "Allocations cannot target reversed entries.",
          `allocations[${index}].entryId`,
        ),
      );
      return;
    }
    validatedOriginals.push(valid.value);
  });

  const resolved: ReceiptAllocation[] = [];
  for (const entry of entries) {
    if (entry.allocations !== undefined) {
      resolved.push(...entry.allocations.map(cloneAllocation));
    } else {
      resolved.push(
        ...validatedOriginals
          .filter((allocation) => allocation.entryId === entry.id)
          .map(cloneAllocation),
      );
    }
  }
  return resolved;
}

function validateRefundRules(
  entries: readonly EffectiveEntry[],
  issues: DomainIssue[],
): void {
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const refundTotals = new Map<string, bigint>();
  for (const entry of entries) {
    if (entry.kind !== "refund") continue;
    const targetId = entry.refundOfEntryId;
    const target = targetId === undefined ? undefined : entriesById.get(targetId);
    if (targetId === undefined || !target) {
      issues.push(
        makeIssue(
          "missing-refund-target",
          "Refund must reference an existing original expense entry.",
          `entries.${entry.id}.refundOfEntryId`,
        ),
      );
      continue;
    }
    if (target.kind !== "expense") {
      issues.push(
        makeIssue(
          "invalid-refund-target",
          "Refunds can only target expense entries (no refund-of-refund chains).",
          `entries.${entry.id}.refundOfEntryId`,
        ),
      );
      continue;
    }
    if (target.accountId !== entry.accountId) {
      issues.push(
        makeIssue(
          "refund-account-mismatch",
          "Refund account must match the original expense account.",
          `entries.${entry.id}.accountId`,
        ),
      );
      continue;
    }
    if (target.amount.currency !== entry.amount.currency) {
      issues.push(
        makeIssue(
          "refund-currency-mismatch",
          "Refund currency must match the original expense currency.",
          `entries.${entry.id}.amount.currency`,
        ),
      );
      continue;
    }
    const previous = refundTotals.get(targetId) ?? 0n;
    refundTotals.set(targetId, previous + BigInt(entry.amount.minorUnits));
  }
  for (const [targetId, total] of refundTotals) {
    const target = entriesById.get(targetId);
    if (!target) continue;
    if (total > BigInt(target.amount.minorUnits)) {
      issues.push(
        makeIssue(
          "refund-cap-exceeded",
          "Total refunds cannot exceed the original expense's effective amount.",
          `entries.${targetId}`,
        ),
      );
    }
  }
}

export function validateEffectiveLedger(
  input: {
    readonly entries: readonly EffectiveEntry[];
    readonly allocations?: readonly ReceiptAllocation[];
  },
  context?: LedgerValidationContext,
): DomainResult<FoldedLedger> {
  const issues: DomainIssue[] = [];
  const seenEntryIds = new Set<string>();
  input.entries.forEach((entry, index) => {
    if (seenEntryIds.has(entry.id)) {
      issues.push(
        makeIssue(
          "duplicate-entry-id",
          `Duplicate entry ID "${entry.id}".`,
          `entries[${index}].id`,
        ),
      );
    }
    seenEntryIds.add(entry.id);
  });

  if (context) {
    const accountsById = new Map(
      context.accounts.map((account) => [account.id, account]),
    );
    input.entries.forEach((entry, index) => {
      const path = `entries[${index}]`;
      const account = accountsById.get(entry.accountId);
      if (!account) {
        issues.push(
          makeIssue(
            "missing-account",
            `Entry account "${entry.accountId}" does not exist.`,
            `${path}.accountId`,
          ),
        );
      } else if (account.currency !== entry.amount.currency) {
        issues.push(
          makeIssue(
            "currency-mismatch",
            "Entry currency must match the account currency.",
            `${path}.amount.currency`,
          ),
        );
      }
      if (entry.categoryId !== undefined && context.categories) {
        if (!context.categories.some((category) => category.id === entry.categoryId)) {
          issues.push(
            makeIssue(
              "missing-category",
              `Entry category "${entry.categoryId}" does not exist.`,
              `${path}.categoryId`,
            ),
          );
        }
      }
      if (entry.payeeId !== undefined && context.payees) {
        if (!context.payees.some((payee) => payee.id === entry.payeeId)) {
          issues.push(
            makeIssue(
              "missing-payee",
              `Entry payee "${entry.payeeId}" does not exist.`,
              `${path}.payeeId`,
            ),
          );
        }
      }
    });
  }

  const resolved = resolveEffectiveAllocations(
    input.entries,
    input.allocations ?? [],
    issues,
  );

  const entriesById = new Map(input.entries.map((entry) => [entry.id, entry]));
  const seenAllocationIds = new Set<string>();
  const totalsByEntry = new Map<string, bigint>();
  resolved.forEach((allocation, index) => {
    const valid = validateAllocationShape(
      allocation,
      `allocations[${index}]`,
    );
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (seenAllocationIds.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-allocation-id",
          `Duplicate allocation ID "${valid.value.id}".`,
          `allocations[${index}].id`,
        ),
      );
    }
    seenAllocationIds.add(valid.value.id);
    const target = entriesById.get(valid.value.entryId);
    if (!target) {
      issues.push(
        makeIssue(
          "missing-allocation-target",
          `Allocation target "${valid.value.entryId}" does not exist.`,
          `allocations[${index}].entryId`,
        ),
      );
      return;
    }
    if (target.kind !== "expense" && target.kind !== "refund") {
      issues.push(
        makeIssue(
          "invalid-allocation-target",
          "Allocations can only target expense or refund entries.",
          `allocations[${index}].entryId`,
        ),
      );
      return;
    }
    if (valid.value.amount.currency !== target.amount.currency) {
      issues.push(
        makeIssue(
          "currency-mismatch",
          "Allocation currency must match the target entry currency.",
          `allocations[${index}].amount.currency`,
        ),
      );
      return;
    }
    if (
      context?.categories &&
      !context.categories.some(
        (category) => category.id === valid.value.categoryId,
      )
    ) {
      issues.push(
        makeIssue(
          "missing-category",
          `Allocation category "${valid.value.categoryId}" does not exist.`,
          `allocations[${index}].categoryId`,
        ),
      );
      return;
    }
    const previous = totalsByEntry.get(target.id) ?? 0n;
    totalsByEntry.set(target.id, previous + BigInt(valid.value.amount.minorUnits));
  });

  for (const [entryId, total] of totalsByEntry) {
    const target = entriesById.get(entryId);
    if (!target) continue;
    if (total !== BigInt(target.amount.minorUnits)) {
      issues.push(
        makeIssue(
          "allocation-sum-mismatch",
          `Allocations for entry "${entryId}" must sum exactly to its effective amount.`,
          `allocations.${entryId}`,
        ),
      );
    }
  }

  validateRefundRules(input.entries, issues);

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const entries = [...input.entries].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const allocations = [...resolved]
    .map(cloneAllocation)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ok: true, value: { entries, allocations } };
}

export function foldLedger(
  input: FoldLedgerInput,
  context?: LedgerValidationContext,
): DomainResult<FoldedLedger> {
  const effective = foldEntryCorrections(input.entries, input.corrections ?? []);
  if (!effective.ok) return effective;
  return validateEffectiveLedger(
    { entries: effective.value, allocations: input.allocations ?? [] },
    context,
  );
}
