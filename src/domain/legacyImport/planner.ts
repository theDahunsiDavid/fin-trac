import { checkAccountWrite, type AccessContext } from "../access";
import { parseIsoDate, parseIsoTimestamp } from "../dates";
import { validateId } from "../ids";
import {
  parseDecimalAmount,
  validateCurrencyCode,
} from "../money";
import {
  validateAccountShare,
  validateCategory,
  validateFinancialAccount,
  validatePayee,
  validateWorkspace,
  validateWorkspaceMembership,
  type Category,
  type FinancialAccount,
} from "../ownership";
import {
  validateSourceDocument,
  type SourceDocument,
} from "../ingestion";
import { validateLedgerEntry, type LedgerEntry } from "../ledger";
import {
  makeIssue,
  sortIssues,
  type DomainIssue,
} from "../result";
import { cloneJsonSafe } from "../safeValues";
import {
  parseLegacyBackupTextForPlanning,
  type LegacyRawRecord,
} from "./legacyAdapter";

export type { LegacyBackupData, LegacyRawRecord } from "./legacyAdapter";

export interface LegacyCategoryRef {
  readonly legacyId?: string;
  readonly name: string;
  readonly rawRecord?: LegacyRawRecord;
}

export interface LegacyTransactionRef {
  readonly legacyId: string;
  readonly rawRecord: LegacyRawRecord;
}

export interface LegacyImportIdFactory {
  sourceDocumentId(): string;
  categoryId(category: LegacyCategoryRef): string;
  entryId(transaction: LegacyTransactionRef): string;
}

export interface LegacyImportRequest {
  actorUserId: string;
  destinationAccount: FinancialAccount;
  access: AccessContext;
  existingSourceDocuments: readonly SourceDocument[];
  existingCategories: readonly Category[];
  existingEntries: readonly LedgerEntry[];
  fileFingerprint?: string;
  idFactory: LegacyImportIdFactory;
  recordedAt: string;
}

export interface LegacyCurrencyTotal {
  readonly currency: string;
  readonly transactionCount: number;
  readonly creditCount: number;
  readonly debitCount: number;
  readonly creditTotalMinorUnits: string;
  readonly debitTotalMinorUnits: string;
}

export type LegacyMappingStatus = "planned" | "rejected" | "existing";

export interface LegacyTransactionMappingPreview {
  readonly legacyTransactionId: string;
  readonly legacyType: string;
  readonly currency: string;
  readonly amountMinorUnits: string | null;
  readonly effectiveDate?: string;
  readonly occurredAt?: string;
  readonly categoryName: string;
  readonly status: LegacyMappingStatus;
  readonly issueCodes: readonly string[];
}

export interface LegacyImportPreview {
  readonly transactionCount: number;
  readonly categoryCount: number;
  readonly totalsByCurrency: readonly LegacyCurrencyTotal[];
  readonly mappings: readonly LegacyTransactionMappingPreview[];
  readonly categoryCreates: number;
  readonly categoryReuses: number;
  readonly entryCreates: number;
  readonly issues: readonly DomainIssue[];
}

export interface LegacyImportPlan {
  readonly sourceDocument: SourceDocument;
  readonly categories: readonly Category[];
  readonly entries: readonly LedgerEntry[];
}

export interface LegacyPlanResult {
  readonly state: "ready" | "noop" | "invalid";
  readonly preview: LegacyImportPreview;
  readonly plan?: LegacyImportPlan;
  readonly issues: readonly DomainIssue[];
}

interface CategoryAnalysis {
  readonly legacyId: string;
  readonly name: string;
  readonly color?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly rawRecord: LegacyRawRecord;
  readonly issues: readonly DomainIssue[];
}

interface TransactionAnalysis {
  readonly legacyId: string;
  readonly legacyIdValid: boolean;
  readonly rawRecord: LegacyRawRecord;
  readonly legacyType: "credit" | "debit" | null;
  readonly legacyTypeText: string;
  readonly currency: string;
  readonly currencySupported: boolean;
  readonly amountMinorUnits: string | null;
  readonly effectiveDate?: string;
  readonly occurredAt?: string;
  readonly legacyDate: string;
  readonly description?: string;
  readonly categoryName?: string;
  readonly tags?: string[];
  readonly legacyCreatedAt?: string;
  readonly legacyUpdatedAt?: string;
  readonly issues: readonly DomainIssue[];
  readonly mapping: LegacyTransactionMappingPreview;
}

interface PreviewBase {
  readonly transactionCount: number;
  readonly categoryCount: number;
  readonly totalsByCurrency: readonly LegacyCurrencyTotal[];
  readonly mappings: readonly LegacyTransactionMappingPreview[];
}

interface BackupExtraction {
  readonly exportedAt?: string;
  readonly transactions: readonly unknown[];
  readonly categories: readonly unknown[];
  readonly issues: readonly DomainIssue[];
}

interface RequestValidation {
  readonly issues: DomainIssue[];
  readonly actorUserId?: string;
  readonly destinationAccount?: FinancialAccount;
  readonly access?: AccessContext;
  readonly existingSourceDocuments: readonly SourceDocument[];
  readonly existingCategories: readonly Category[];
  readonly existingEntries: readonly LedgerEntry[];
  readonly recordedAt?: string;
  readonly fileFingerprint?: string;
  readonly idFactory?: LegacyImportIdFactory;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildPreview(
  base: PreviewBase,
  counts: {
    categoryCreates: number;
    categoryReuses: number;
    entryCreates: number;
  },
  issues: readonly DomainIssue[],
  mappingStatusOverride?: LegacyMappingStatus,
): LegacyImportPreview {
  const sortedIssues = sortIssues(issues);
  return {
    transactionCount: base.transactionCount,
    categoryCount: base.categoryCount,
    totalsByCurrency: base.totalsByCurrency,
    mappings: base.mappings.map((mapping) =>
      mappingStatusOverride === undefined
        ? { ...mapping }
        : { ...mapping, status: mappingStatusOverride },
    ),
    categoryCreates: counts.categoryCreates,
    categoryReuses: counts.categoryReuses,
    entryCreates: counts.entryCreates,
    issues: sortedIssues,
  };
}

function emptyPreview(issues: readonly DomainIssue[]): LegacyImportPreview {
  return buildPreview(
    {
      transactionCount: 0,
      categoryCount: 0,
      totalsByCurrency: [],
      mappings: [],
    },
    { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
    issues,
  );
}

function invalidResult(
  preview: LegacyImportPreview,
  issues: readonly DomainIssue[],
): LegacyPlanResult {
  const sortedIssues = sortIssues(issues);
  return {
    state: "invalid",
    preview: { ...preview, issues: sortedIssues },
    issues: sortedIssues,
  };
}

function extractBackup(
  backup: unknown,
): { readonly fatal: readonly DomainIssue[] } | BackupExtraction {
  if (!isPlainObject(backup)) {
    return {
      fatal: [
        makeIssue("invalid-backup", "Legacy backup data must be an object.", "backup"),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const exportedAt = parseIsoTimestamp(backup.exportedAt, "backup.exportedAt");
  if (!exportedAt.ok) issues.push(...exportedAt.issues);
  let transactions: readonly unknown[] = [];
  if (Array.isArray(backup.transactions)) {
    transactions = Array.from(backup.transactions as readonly unknown[]);
  } else {
    issues.push(
      makeIssue(
        "invalid-backup",
        "Legacy backup transactions must be an array.",
        "backup.transactions",
      ),
    );
  }
  let categories: readonly unknown[] = [];
  if (Array.isArray(backup.categories)) {
    categories = Array.from(backup.categories as readonly unknown[]);
  } else {
    issues.push(
      makeIssue(
        "invalid-backup",
        "Legacy backup categories must be an array.",
        "backup.categories",
      ),
    );
  }
  return {
    ...(exportedAt.ok ? { exportedAt: exportedAt.value } : {}),
    transactions,
    categories,
    issues: sortIssues(issues),
  };
}

function analyzeCategories(
  rawCategories: readonly unknown[],
  issues: DomainIssue[],
): CategoryAnalysis[] {
  const sorted = rawCategories
    .map((raw, index) => ({
      raw,
      index,
      sortId:
        isPlainObject(raw) && typeof raw.id === "string" ? raw.id : "",
    }))
    .sort((a, b) => {
      const byId = compareStrings(a.sortId, b.sortId);
      return byId !== 0 ? byId : a.index - b.index;
    });

  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const analyses: CategoryAnalysis[] = [];

  for (const { raw, index } of sorted) {
    if (!isPlainObject(raw)) {
      issues.push(
        makeIssue(
          "invalid-category-record",
          "Legacy category record must be an object.",
          `categories[${index}]`,
        ),
      );
      continue;
    }
    const legacyId = typeof raw.id === "string" ? raw.id : "";
    const path = `categories.${legacyId || index}`;
    const categoryIssues: DomainIssue[] = [];
    if (!isNonEmptyString(raw.id)) {
      categoryIssues.push(
        makeIssue(
          "invalid-legacy-category-id",
          "Legacy category ID must be a non-empty string.",
          `${path}.id`,
        ),
      );
    } else if (seenIds.has(raw.id)) {
      categoryIssues.push(
        makeIssue(
          "duplicate-legacy-category-id",
          `Duplicate legacy category ID "${raw.id}".`,
          `${path}.id`,
        ),
      );
    } else {
      seenIds.add(raw.id);
    }

    const name = typeof raw.name === "string" ? raw.name : "";
    if (!isNonEmptyString(raw.name)) {
      categoryIssues.push(
        makeIssue(
          "invalid-category-name",
          "Legacy category name must be a non-empty string.",
          `${path}.name`,
        ),
      );
    } else if (seenNames.has(raw.name)) {
      categoryIssues.push(
        makeIssue(
          "legacy-category-name-conflict",
          `Duplicate legacy category name "${raw.name}".`,
          `${path}.name`,
        ),
      );
    } else {
      seenNames.add(raw.name);
    }

    let color: string | undefined;
    if (raw.color !== undefined) {
      if (!isNonEmptyString(raw.color)) {
        categoryIssues.push(
          makeIssue(
            "invalid-category-color",
            "Legacy category color must be a non-empty string when present.",
            `${path}.color`,
          ),
        );
      } else {
        color = raw.color;
      }
    }

    let createdAt: string | undefined;
    if (raw.createdAt !== undefined) {
      const parsed = parseIsoTimestamp(raw.createdAt, `${path}.createdAt`);
      if (!parsed.ok) categoryIssues.push(...parsed.issues);
      else createdAt = parsed.value;
    }
    let updatedAt: string | undefined;
    if (raw.updatedAt !== undefined) {
      const parsed = parseIsoTimestamp(raw.updatedAt, `${path}.updatedAt`);
      if (!parsed.ok) categoryIssues.push(...parsed.issues);
      else updatedAt = parsed.value;
    }

    const clonedRaw = cloneJsonSafe(raw, `${path}.rawRecord`);
    let rawRecord: LegacyRawRecord;
    if (!clonedRaw.ok) {
      categoryIssues.push(...clonedRaw.issues);
      rawRecord = {};
    } else {
      rawRecord = clonedRaw.value as LegacyRawRecord;
    }
    issues.push(...categoryIssues);
    analyses.push({
      legacyId,
      name,
      ...(color === undefined ? {} : { color }),
      ...(createdAt === undefined ? {} : { createdAt }),
      ...(updatedAt === undefined ? {} : { updatedAt }),
      rawRecord,
      issues: categoryIssues,
    });
  }
  return analyses;
}

function analyzeTransactions(
  rawTransactions: readonly unknown[],
  destinationCurrency: string,
  issues: DomainIssue[],
): {
  analyses: TransactionAnalysis[];
  totalsByCurrency: LegacyCurrencyTotal[];
} {
  const sorted = rawTransactions
    .map((raw, index) => ({
      raw,
      index,
      sortId:
        isPlainObject(raw) && typeof raw.id === "string" ? raw.id : "",
    }))
    .sort((a, b) => {
      const byId = compareStrings(a.sortId, b.sortId);
      return byId !== 0 ? byId : a.index - b.index;
    });

  const seenIds = new Set<string>();
  const analyses: TransactionAnalysis[] = [];
  const totals = new Map<
    string,
    {
      transactionCount: number;
      creditCount: number;
      debitCount: number;
      creditTotal: bigint;
      debitTotal: bigint;
    }
  >();

  for (const { raw, index } of sorted) {
    const record = isPlainObject(raw) ? raw : {};
    const legacyId = typeof record.id === "string" ? record.id : "";
    const path = `transactions.${legacyId || index}`;
    const transactionIssues: DomainIssue[] = [];

    let legacyIdValid = true;
    if (!isNonEmptyString(record.id)) {
      legacyIdValid = false;
      transactionIssues.push(
        makeIssue(
          "invalid-legacy-transaction-id",
          "Legacy transaction ID must be a non-empty string.",
          `${path}.id`,
        ),
      );
    } else if (seenIds.has(record.id)) {
      legacyIdValid = false;
      transactionIssues.push(
        makeIssue(
          "duplicate-legacy-transaction-id",
          `Duplicate legacy transaction ID "${record.id}".`,
          `${path}.id`,
        ),
      );
    } else {
      seenIds.add(record.id);
    }

    let legacyType: "credit" | "debit" | null = null;
    if (record.type === "credit" || record.type === "debit") {
      legacyType = record.type;
    } else {
      transactionIssues.push(
        makeIssue(
          "invalid-legacy-type",
          'Legacy transaction type must be "credit" or "debit".',
          `${path}.type`,
        ),
      );
    }
    const legacyTypeText = typeof record.type === "string" ? record.type : "";

    let currency = "";
    let currencySupported = false;
    if (typeof record.currency !== "string") {
      transactionIssues.push(
        makeIssue(
          "invalid-currency",
          "Legacy transaction currency must be a string.",
          `${path}.currency`,
        ),
      );
    } else {
      currency = record.currency;
      const currencySpec = validateCurrencyCode(
        record.currency,
        `${path}.currency`,
      );
      if (!currencySpec.ok) {
        transactionIssues.push(...currencySpec.issues);
      } else {
        currencySupported = true;
      }
      if (
        destinationCurrency !== "" &&
        record.currency !== destinationCurrency
      ) {
        transactionIssues.push(
          makeIssue(
            "currency-mismatch",
            "Legacy transaction currency must exactly match the destination account currency.",
            `${path}.currency`,
          ),
        );
      }
    }

    let amountMinorUnits: string | null = null;
    if (
      typeof record.amount !== "number" ||
      !Number.isFinite(record.amount) ||
      record.amount <= 0 ||
      record.amount > Number.MAX_SAFE_INTEGER
    ) {
      transactionIssues.push(
        makeIssue(
          "invalid-legacy-amount",
          "Legacy amount must be a finite positive number within safe range.",
          `${path}.amount`,
        ),
      );
    } else {
      const text = String(record.amount);
      if (!/^\d+(\.\d+)?$/.test(text)) {
        transactionIssues.push(
          makeIssue(
            "invalid-legacy-amount",
            "Legacy amount must render as a plain unsigned decimal string.",
            `${path}.amount`,
          ),
        );
      } else if (currencySupported) {
        const parsed = parseDecimalAmount(
          text,
          currency,
          `${path}.amount`,
        );
        if (!parsed.ok) {
          transactionIssues.push(...parsed.issues);
        } else {
          amountMinorUnits = parsed.value;
        }
      }
    }

    let effectiveDate: string | undefined;
    let occurredAt: string | undefined;
    const legacyDate = typeof record.date === "string" ? record.date : "";
    if (!isNonEmptyString(record.date)) {
      transactionIssues.push(
        makeIssue(
          "invalid-date",
          "Legacy transaction date must be a non-empty string.",
          `${path}.date`,
        ),
      );
    } else {
      const dateOnly = parseIsoDate(record.date, `${path}.date`);
      if (dateOnly.ok) {
        effectiveDate = record.date;
      } else {
        const timestamp = parseIsoTimestamp(record.date, `${path}.date`);
        if (timestamp.ok) {
          const datePart = record.date.slice(0, 10);
          const parsedDate = parseIsoDate(datePart, `${path}.date`);
          if (parsedDate.ok) {
            effectiveDate = datePart;
            occurredAt = record.date;
          } else {
            transactionIssues.push(
              makeIssue(
                "invalid-date",
                "Legacy timestamp date component is invalid.",
                `${path}.date`,
              ),
            );
          }
        } else {
          transactionIssues.push(
            makeIssue(
              "invalid-date",
              "Legacy date must be a valid YYYY-MM-DD date or full ISO timestamp with offset.",
              `${path}.date`,
            ),
          );
        }
      }
    }

    const description =
      typeof record.description === "string" ? record.description : undefined;
    if (description === undefined) {
      transactionIssues.push(
        makeIssue(
          "invalid-description",
          "Legacy description must be a string.",
          `${path}.description`,
        ),
      );
    }

    const categoryName =
      typeof record.category === "string" ? record.category : undefined;
    if (!isNonEmptyString(record.category)) {
      transactionIssues.push(
        makeIssue(
          "invalid-category-name",
          "Legacy transaction category must be a non-empty string.",
          `${path}.category`,
        ),
      );
    }

    let tags: string[] | undefined;
    if (record.tags !== undefined) {
      const rawTags = Array.isArray(record.tags)
        ? Array.from(record.tags as readonly unknown[])
        : undefined;
      if (
        rawTags === undefined ||
        rawTags.some((tag) => typeof tag !== "string")
      ) {
        transactionIssues.push(
          makeIssue(
            "invalid-tags",
            "Legacy tags must be an array of strings when present.",
            `${path}.tags`,
          ),
        );
      } else {
        tags = [...(rawTags as string[])];
      }
    }

    let legacyCreatedAt: string | undefined;
    const created = parseIsoTimestamp(record.createdAt, `${path}.createdAt`);
    if (!created.ok) transactionIssues.push(...created.issues);
    else legacyCreatedAt = created.value;

    let legacyUpdatedAt: string | undefined;
    const updated = parseIsoTimestamp(record.updatedAt, `${path}.updatedAt`);
    if (!updated.ok) transactionIssues.push(...updated.issues);
    else legacyUpdatedAt = updated.value;

    const clonedRawRecord = cloneJsonSafe(record, `${path}.rawRecord`);
    let rawRecord: LegacyRawRecord;
    if (!clonedRawRecord.ok) {
      transactionIssues.push(...clonedRawRecord.issues);
      rawRecord = {};
    } else {
      rawRecord = clonedRawRecord.value as LegacyRawRecord;
    }
    issues.push(...transactionIssues);

    const issueCodes = [
      ...new Set(transactionIssues.map((issue) => issue.code)),
    ].sort(compareStrings);
    const mapping: LegacyTransactionMappingPreview = {
      legacyTransactionId: legacyId,
      legacyType: legacyTypeText,
      currency,
      amountMinorUnits,
      ...(effectiveDate === undefined ? {} : { effectiveDate }),
      ...(occurredAt === undefined ? {} : { occurredAt }),
      categoryName: categoryName ?? "",
      status: transactionIssues.length === 0 ? "planned" : "rejected",
      issueCodes,
    };

    const currencyKey = typeof record.currency === "string" ? record.currency : "";
    const total = totals.get(currencyKey) ?? {
      transactionCount: 0,
      creditCount: 0,
      debitCount: 0,
      creditTotal: 0n,
      debitTotal: 0n,
    };
    total.transactionCount += 1;
    if (legacyType === "credit") total.creditCount += 1;
    if (legacyType === "debit") total.debitCount += 1;
    if (amountMinorUnits !== null && legacyType === "credit") {
      total.creditTotal += BigInt(amountMinorUnits);
    }
    if (amountMinorUnits !== null && legacyType === "debit") {
      total.debitTotal += BigInt(amountMinorUnits);
    }
    totals.set(currencyKey, total);

    analyses.push({
      legacyId,
      legacyIdValid,
      rawRecord,
      legacyType,
      legacyTypeText,
      currency,
      currencySupported,
      amountMinorUnits,
      ...(effectiveDate === undefined ? {} : { effectiveDate }),
      ...(occurredAt === undefined ? {} : { occurredAt }),
      legacyDate,
      ...(description === undefined ? {} : { description }),
      ...(categoryName === undefined ? {} : { categoryName }),
      ...(tags === undefined ? {} : { tags }),
      ...(legacyCreatedAt === undefined ? {} : { legacyCreatedAt }),
      ...(legacyUpdatedAt === undefined ? {} : { legacyUpdatedAt }),
      issues: transactionIssues,
      mapping,
    });
  }

  const totalsByCurrency: LegacyCurrencyTotal[] = [...totals.entries()]
    .map(([currency, total]) => ({
      currency,
      transactionCount: total.transactionCount,
      creditCount: total.creditCount,
      debitCount: total.debitCount,
      creditTotalMinorUnits: total.creditTotal.toString(),
      debitTotalMinorUnits: total.debitTotal.toString(),
    }))
    .sort((a, b) => compareStrings(a.currency, b.currency));

  return { analyses, totalsByCurrency };
}

function validateRequest(request: unknown): RequestValidation {
  if (!isPlainObject(request)) {
    return {
      issues: [
        makeIssue("invalid-request", "Legacy import request must be an object.", "request"),
      ],
      existingSourceDocuments: [],
      existingCategories: [],
      existingEntries: [],
    };
  }
  const issues: DomainIssue[] = [];
  const actor = validateId(request.actorUserId, "request.actorUserId");
  if (!actor.ok) issues.push(...actor.issues);

  let destinationAccount: FinancialAccount | undefined;
  const destination = validateFinancialAccount(
    request.destinationAccount,
    "request.destinationAccount",
  );
  if (!destination.ok) {
    issues.push(...destination.issues);
  } else {
    destinationAccount = destination.value;
  }

  let access: AccessContext | undefined;
  if (
    !isPlainObject(request.access) ||
    !Array.isArray(request.access.accounts) ||
    !Array.isArray(request.access.workspaces) ||
    !Array.isArray(request.access.memberships) ||
    !Array.isArray(request.access.shares)
  ) {
    issues.push(
      makeIssue(
        "account-write-denied",
        "Access context is missing or malformed.",
        "request.access",
      ),
    );
  } else {
    const accessIssues: DomainIssue[] = [];
    const accessActor = validateId(
      request.access.actorUserId,
      "request.access.actorUserId",
    );
    if (!accessActor.ok) accessIssues.push(...accessActor.issues);
    const accessAccounts = Array.from(
      request.access.accounts as readonly unknown[],
    );
    const accessWorkspaces = Array.from(
      request.access.workspaces as readonly unknown[],
    );
    const accessMemberships = Array.from(
      request.access.memberships as readonly unknown[],
    );
    const accessShares = Array.from(
      request.access.shares as readonly unknown[],
    );
    accessAccounts.forEach((account, index) => {
      const valid = validateFinancialAccount(
        account,
        `request.access.accounts[${index}]`,
      );
      if (!valid.ok) accessIssues.push(...valid.issues);
    });
    accessWorkspaces.forEach((workspace, index) => {
      const valid = validateWorkspace(
        workspace,
        `request.access.workspaces[${index}]`,
      );
      if (!valid.ok) accessIssues.push(...valid.issues);
    });
    accessMemberships.forEach((membership, index) => {
      const valid = validateWorkspaceMembership(
        membership,
        `request.access.memberships[${index}]`,
      );
      if (!valid.ok) accessIssues.push(...valid.issues);
    });
    accessShares.forEach((share, index) => {
      const valid = validateAccountShare(
        share,
        `request.access.shares[${index}]`,
      );
      if (!valid.ok) accessIssues.push(...valid.issues);
    });
    if (request.access.categories !== undefined) {
      if (!Array.isArray(request.access.categories)) {
        accessIssues.push(
          makeIssue(
            "invalid-access",
            "Access categories must be an array when present.",
            "request.access.categories",
          ),
        );
      } else {
        Array.from(
          request.access.categories as readonly unknown[],
        ).forEach((category, index) => {
          const valid = validateCategory(
            category,
            `request.access.categories[${index}]`,
          );
          if (!valid.ok) accessIssues.push(...valid.issues);
        });
      }
    }
    if (request.access.payees !== undefined) {
      if (!Array.isArray(request.access.payees)) {
        accessIssues.push(
          makeIssue(
            "invalid-access",
            "Access payees must be an array when present.",
            "request.access.payees",
          ),
        );
      } else {
        Array.from(
          request.access.payees as readonly unknown[],
        ).forEach((payee, index) => {
          const valid = validatePayee(
            payee,
            `request.access.payees[${index}]`,
          );
          if (!valid.ok) accessIssues.push(...valid.issues);
        });
      }
    }
    if (accessIssues.length > 0) {
      issues.push(...accessIssues);
    } else {
      access = request.access as unknown as AccessContext;
      if (actor.ok && destination.ok) {
        if (access.actorUserId !== actor.value) {
          issues.push(
            makeIssue(
              "account-write-denied",
              "Access context actor must match the request actor.",
              "request.access.actorUserId",
            ),
          );
        } else {
          const write = checkAccountWrite(access, destination.value.id);
          if (!write.ok) {
            issues.push(...write.issues);
          } else if (
            write.value.ownerUserId !== destination.value.ownerUserId ||
            destination.value.ownerUserId !== actor.value
          ) {
            issues.push(
              makeIssue(
                "account-write-denied",
                "Only the destination account owner can import into it.",
                "request.destinationAccount",
              ),
            );
          }
        }
      }
    }
  }

  let recordedAt: string | undefined;
  const parsedRecordedAt = parseIsoTimestamp(request.recordedAt, "request.recordedAt");
  if (!parsedRecordedAt.ok) issues.push(...parsedRecordedAt.issues);
  else recordedAt = parsedRecordedAt.value;

  let fileFingerprint: string | undefined;
  if (request.fileFingerprint !== undefined) {
    if (!isNonEmptyString(request.fileFingerprint)) {
      issues.push(
        makeIssue(
          "invalid-file-fingerprint",
          "fileFingerprint must be a non-empty string when present.",
          "request.fileFingerprint",
        ),
      );
    } else {
      fileFingerprint = request.fileFingerprint;
    }
  }

  let idFactory: LegacyImportIdFactory | undefined;
  if (
    !isPlainObject(request.idFactory) ||
    typeof request.idFactory.sourceDocumentId !== "function" ||
    typeof request.idFactory.categoryId !== "function" ||
    typeof request.idFactory.entryId !== "function"
  ) {
    issues.push(
      makeIssue(
        "invalid-id-factory",
        "idFactory must provide sourceDocumentId, categoryId, and entryId functions.",
        "request.idFactory",
      ),
    );
  } else {
    idFactory = request.idFactory as unknown as LegacyImportIdFactory;
  }

  const existingSourceDocuments: SourceDocument[] = [];
  if (!Array.isArray(request.existingSourceDocuments)) {
    issues.push(
      makeIssue(
        "invalid-existing-data",
        "existingSourceDocuments must be an array.",
        "request.existingSourceDocuments",
      ),
    );
  } else {
    const seenDocIds = new Set<string>();
    Array.from(
      request.existingSourceDocuments as readonly unknown[],
    ).forEach((doc, index) => {
      const valid = validateSourceDocument(
        doc,
        `request.existingSourceDocuments[${index}]`,
      );
      if (!valid.ok) {
        issues.push(...valid.issues);
        return;
      }
      if (seenDocIds.has(valid.value.id)) {
        issues.push(
          makeIssue(
            "duplicate-source-document-id",
            `Duplicate source document ID "${valid.value.id}".`,
            `request.existingSourceDocuments[${index}].id`,
          ),
        );
        return;
      }
      seenDocIds.add(valid.value.id);
      existingSourceDocuments.push(valid.value);
    });
  }

  const existingCategories: Category[] = [];
  if (!Array.isArray(request.existingCategories)) {
    issues.push(
      makeIssue(
        "invalid-existing-data",
        "existingCategories must be an array.",
        "request.existingCategories",
      ),
    );
  } else {
    const seenCategoryIds = new Set<string>();
    Array.from(
      request.existingCategories as readonly unknown[],
    ).forEach((category, index) => {
      const valid = validateCategory(
        category,
        `request.existingCategories[${index}]`,
      );
      if (!valid.ok) {
        issues.push(...valid.issues);
        return;
      }
      if (seenCategoryIds.has(valid.value.id)) {
        issues.push(
          makeIssue(
            "duplicate-category-id",
            `Duplicate category ID "${valid.value.id}".`,
            `request.existingCategories[${index}].id`,
          ),
        );
        return;
      }
      seenCategoryIds.add(valid.value.id);
      existingCategories.push(valid.value);
    });
  }

  const existingEntries: LedgerEntry[] = [];
  if (!Array.isArray(request.existingEntries)) {
    issues.push(
      makeIssue(
        "invalid-existing-data",
        "existingEntries must be an array.",
        "request.existingEntries",
      ),
    );
  } else {
    const seenEntryIds = new Set<string>();
    Array.from(
      request.existingEntries as readonly unknown[],
    ).forEach((entry, index) => {
      const valid = validateLedgerEntry(
        entry,
        `request.existingEntries[${index}]`,
      );
      if (!valid.ok) {
        issues.push(...valid.issues);
        return;
      }
      if (seenEntryIds.has(valid.value.id)) {
        issues.push(
          makeIssue(
            "duplicate-entry-id",
            `Duplicate entry ID "${valid.value.id}".`,
            `request.existingEntries[${index}].id`,
          ),
        );
        return;
      }
      seenEntryIds.add(valid.value.id);
      existingEntries.push(valid.value);
    });
  }

  return {
    issues: sortIssues(issues),
    ...(actor.ok ? { actorUserId: actor.value } : {}),
    ...(destinationAccount === undefined ? {} : { destinationAccount }),
    ...(access === undefined ? {} : { access }),
    existingSourceDocuments,
    existingCategories,
    existingEntries,
    ...(recordedAt === undefined ? {} : { recordedAt }),
    ...(fileFingerprint === undefined ? {} : { fileFingerprint }),
    ...(idFactory === undefined ? {} : { idFactory }),
  };
}

export function planLegacyImport(
  backup: unknown,
  request: LegacyImportRequest,
): LegacyPlanResult {
  return planLegacyImportInternal(backup, request, []);
}

function planLegacyImportInternal(
  backup: unknown,
  request: LegacyImportRequest,
  extraEnvelopeIssues: readonly DomainIssue[],
): LegacyPlanResult {
  const extracted = extractBackup(backup);
  if ("fatal" in extracted) {
    return invalidResult(emptyPreview(extracted.fatal), extracted.fatal);
  }

  const rawDestination =
    isPlainObject(request) && isPlainObject(request.destinationAccount)
      ? request.destinationAccount
      : undefined;
  const destinationCurrency =
    rawDestination !== undefined && typeof rawDestination.currency === "string"
      ? rawDestination.currency
      : "";

  const analysisIssues: DomainIssue[] = [];
  const categoryAnalyses = analyzeCategories(
    extracted.categories,
    analysisIssues,
  );
  const { analyses: transactionAnalyses, totalsByCurrency } =
    analyzeTransactions(
      extracted.transactions,
      destinationCurrency,
      analysisIssues,
    );

  const previewBase: PreviewBase = {
    transactionCount: extracted.transactions.length,
    categoryCount: extracted.categories.length,
    totalsByCurrency,
    mappings: transactionAnalyses.map((analysis) => analysis.mapping),
  };
  const envelopeIssues = [...extraEnvelopeIssues, ...extracted.issues];

  const validatedRequest = validateRequest(request);
  if (validatedRequest.issues.length > 0) {
    const issues = [...envelopeIssues, ...analysisIssues, ...validatedRequest.issues];
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        issues,
      ),
      issues,
    );
  }
  if (envelopeIssues.length > 0) {
    const issues = [...envelopeIssues, ...analysisIssues];
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        issues,
      ),
      issues,
    );
  }

  const destinationAccount = validatedRequest.destinationAccount!;
  const actorUserId = validatedRequest.actorUserId!;
  const recordedAt = validatedRequest.recordedAt!;
  const idFactory = validatedRequest.idFactory!;

  if (validatedRequest.fileFingerprint !== undefined) {
    const matchingDocs = validatedRequest.existingSourceDocuments.filter(
      (doc) => doc.fileFingerprint === validatedRequest.fileFingerprint,
    );
    const isSameDestination = (doc: SourceDocument): boolean =>
      doc.kind === "legacy-backup-v1" &&
      doc.ownerUserId === destinationAccount.ownerUserId &&
      doc.accountId === destinationAccount.id;
    const foreignMatch = matchingDocs.find((doc) => !isSameDestination(doc));
    if (foreignMatch) {
      const issues = [
        ...analysisIssues,
        makeIssue(
          "fingerprint-used-elsewhere",
          "fileFingerprint is already used for another destination account or owner.",
          "request.fileFingerprint",
        ),
      ];
      return invalidResult(
        buildPreview(
          previewBase,
          { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
          issues,
        ),
        issues,
      );
    }
    if (matchingDocs.length > 0) {
      return {
        state: "noop",
        preview: buildPreview(
          previewBase,
          { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
          [],
          "existing",
        ),
        issues: [],
      };
    }
  }

  if (analysisIssues.length > 0) {
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        analysisIssues,
      ),
      analysisIssues,
    );
  }

  const backupCategoryIds = new Set(
    categoryAnalyses.map((category) => category.legacyId),
  );
  const backupTransactionIds = new Set(
    transactionAnalyses.map((transaction) => transaction.legacyId),
  );
  const collisionIssues: DomainIssue[] = [];
  validatedRequest.existingEntries.forEach((entry, index) => {
    if (
      entry.provenance.kind === "legacy-backup" &&
      backupTransactionIds.has(entry.provenance.legacyTransactionId)
    ) {
      collisionIssues.push(
        makeIssue(
          "legacy-id-conflict",
          `Legacy transaction ID "${entry.provenance.legacyTransactionId}" already exists in entry provenance.`,
          `request.existingEntries[${index}].provenance.legacyTransactionId`,
        ),
      );
    }
  });
  validatedRequest.existingCategories.forEach((category, index) => {
    if (
      category.provenance?.kind === "legacy-backup" &&
      backupCategoryIds.has(category.provenance.legacyCategoryId)
    ) {
      collisionIssues.push(
        makeIssue(
          "legacy-category-id-conflict",
          `Legacy category ID "${category.provenance.legacyCategoryId}" already exists in category provenance.`,
          `request.existingCategories[${index}].provenance.legacyCategoryId`,
        ),
      );
    }
  });
  if (collisionIssues.length > 0) {
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        collisionIssues,
      ),
      collisionIssues,
    );
  }

  const reservedIds = new Set<string>();
  reservedIds.add(destinationAccount.id);
  const validatedAccess = validatedRequest.access!;
  for (const account of validatedAccess.accounts) reservedIds.add(account.id);
  for (const workspace of validatedAccess.workspaces) {
    reservedIds.add(workspace.id);
  }
  for (const membership of validatedAccess.memberships) {
    reservedIds.add(membership.id);
  }
  for (const share of validatedAccess.shares) reservedIds.add(share.id);
  if (validatedAccess.categories !== undefined) {
    for (const category of validatedAccess.categories) reservedIds.add(category.id);
  }
  if (validatedAccess.payees !== undefined) {
    for (const payee of validatedAccess.payees) reservedIds.add(payee.id);
  }
  for (const doc of validatedRequest.existingSourceDocuments) {
    reservedIds.add(doc.id);
  }
  for (const category of validatedRequest.existingCategories) {
    reservedIds.add(category.id);
  }
  for (const entry of validatedRequest.existingEntries) {
    reservedIds.add(entry.id);
  }
  const generatedIds = new Set<string>();
  const planIssues: DomainIssue[] = [];

  const makeId = (
    call: () => string,
    path: string,
    targetIssues: DomainIssue[],
  ): string | undefined => {
    let value: unknown;
    try {
      value = call();
    } catch {
      targetIssues.push(
        makeIssue(
          "id-factory-error",
          "Injected ID factory threw while generating a canonical ID.",
          path,
        ),
      );
      return undefined;
    }
    const valid = validateId(value, path);
    if (!valid.ok) {
      targetIssues.push(...valid.issues);
      return undefined;
    }
    if (reservedIds.has(valid.value) || generatedIds.has(valid.value)) {
      targetIssues.push(
        makeIssue(
          "generated-id-collision",
          `Generated canonical ID "${valid.value}" collides with an existing or generated ID.`,
          path,
        ),
      );
      return undefined;
    }
    generatedIds.add(valid.value);
    return valid.value;
  };

  const sourceDocumentIdValue = makeId(
    () => idFactory.sourceDocumentId(),
    "sourceDocument.id",
    planIssues,
  );
  if (sourceDocumentIdValue === undefined) {
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        planIssues,
      ),
      planIssues,
    );
  }

  const sourceDocumentCandidate: SourceDocument = {
    id: sourceDocumentIdValue,
    ownerUserId: destinationAccount.ownerUserId,
    kind: "legacy-backup-v1",
    ...(validatedRequest.fileFingerprint === undefined
      ? {}
      : { fileFingerprint: validatedRequest.fileFingerprint }),
    accountId: destinationAccount.id,
    originalExportedAt: extracted.exportedAt!,
    receivedAt: recordedAt,
    createdAt: recordedAt,
  };
  const validatedSourceDocument = validateSourceDocument(
    sourceDocumentCandidate,
    "sourceDocument",
  );
  if (!validatedSourceDocument.ok) {
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        validatedSourceDocument.issues,
      ),
      validatedSourceDocument.issues,
    );
  }

  const existingOwnerCategories = new Map<string, Category[]>();
  for (const category of validatedRequest.existingCategories) {
    if (category.ownerUserId !== destinationAccount.ownerUserId) continue;
    const list = existingOwnerCategories.get(category.name) ?? [];
    list.push(category);
    existingOwnerCategories.set(category.name, list);
  }

  const backupCategoryByName = new Map<string, CategoryAnalysis>();
  for (const category of categoryAnalyses) {
    backupCategoryByName.set(category.name, category);
  }
  const implicitCategoryNames = new Set<string>();
  for (const transaction of transactionAnalyses) {
    const categoryName = transaction.categoryName!;
    if (!backupCategoryByName.has(categoryName)) {
      implicitCategoryNames.add(categoryName);
    }
  }

  const requiredCategories: (
    | { kind: "legacy"; analysis: CategoryAnalysis }
    | { kind: "implicit"; name: string }
  )[] = [
    ...[...categoryAnalyses]
      .sort((a, b) => compareStrings(a.legacyId, b.legacyId))
      .map((analysis) => ({ kind: "legacy" as const, analysis })),
    ...[...implicitCategoryNames]
      .sort(compareStrings)
      .map((name) => ({ kind: "implicit" as const, name })),
  ];

  const plannedCategories: Category[] = [];
  const categoryIdByName = new Map<string, string>();
  let categoryReuses = 0;

  for (const required of requiredCategories) {
    const name =
      required.kind === "legacy" ? required.analysis.name : required.name;
    const existingMatches = existingOwnerCategories.get(name) ?? [];
    if (existingMatches.length > 1) {
      planIssues.push(
        makeIssue(
          "legacy-category-name-conflict",
          `Existing owner categories contain multiple entries named "${name}".`,
          `categories.${name}`,
        ),
      );
      continue;
    }
    if (existingMatches.length === 1) {
      categoryReuses += 1;
      categoryIdByName.set(name, existingMatches[0].id);
      continue;
    }
    const ref: LegacyCategoryRef =
      required.kind === "legacy"
        ? {
            legacyId: required.analysis.legacyId,
            name,
            rawRecord: required.analysis.rawRecord,
          }
        : { name };
    const categoryId = makeId(
      () => idFactory.categoryId(ref),
      `categories.${name}.id`,
      planIssues,
    );
    if (categoryId === undefined) continue;
    const category: Category = {
      id: categoryId,
      ownerUserId: destinationAccount.ownerUserId,
      name,
      ...(required.kind === "legacy" && required.analysis.color !== undefined
        ? { color: required.analysis.color }
        : {}),
      ...(required.kind === "legacy" && required.analysis.createdAt !== undefined
        ? { createdAt: required.analysis.createdAt }
        : {}),
      ...(required.kind === "legacy" && required.analysis.updatedAt !== undefined
        ? { updatedAt: required.analysis.updatedAt }
        : {}),
      ...(required.kind === "legacy"
        ? {
            provenance: {
              kind: "legacy-backup" as const,
              sourceDocumentId: sourceDocumentIdValue,
              legacyCategoryId: required.analysis.legacyId,
              rawRecord: required.analysis.rawRecord,
            },
          }
        : {}),
    };
    const validatedCategory = validateCategory(
      category,
      `categories.${name}`,
    );
    if (!validatedCategory.ok) {
      planIssues.push(...validatedCategory.issues);
      continue;
    }
    plannedCategories.push(validatedCategory.value);
    categoryIdByName.set(name, categoryId);
  }

  if (planIssues.length > 0) {
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        planIssues,
      ),
      planIssues,
    );
  }

  const plannedEntries: LedgerEntry[] = [];
  for (const transaction of transactionAnalyses) {
    const categoryId = categoryIdByName.get(transaction.categoryName!);
    if (categoryId === undefined) {
      planIssues.push(
        makeIssue(
          "invalid-category",
          `Category "${transaction.categoryName}" could not be resolved.`,
          `transactions.${transaction.legacyId}.category`,
        ),
      );
      continue;
    }
    const entryId = makeId(
      () =>
        idFactory.entryId({
          legacyId: transaction.legacyId,
          rawRecord: transaction.rawRecord,
        }),
      `entries.${transaction.legacyId}.id`,
      planIssues,
    );
    if (entryId === undefined) continue;
    const legacyCategory = backupCategoryByName.get(transaction.categoryName!);
    const entry: LedgerEntry = {
      id: entryId,
      accountId: destinationAccount.id,
      kind: transaction.legacyType === "credit" ? "income" : "expense",
      direction: transaction.legacyType === "credit" ? "inflow" : "outflow",
      amount: {
        currency: transaction.currency,
        minorUnits: transaction.amountMinorUnits!,
      },
      effectiveDate: transaction.effectiveDate!,
      ...(transaction.occurredAt === undefined
        ? {}
        : { occurredAt: transaction.occurredAt }),
      description: transaction.description!,
      categoryId,
      ...(transaction.tags === undefined ? {} : { tags: transaction.tags }),
      recordedAt,
      createdBy: actorUserId,
      provenance: {
        kind: "legacy-backup",
        sourceDocumentId: sourceDocumentIdValue,
        legacyTransactionId: transaction.legacyId,
        legacyCategoryName: transaction.categoryName!,
        ...(legacyCategory === undefined
          ? {}
          : { legacyCategoryId: legacyCategory.legacyId }),
        legacyType: transaction.legacyType!,
        legacyDate: transaction.legacyDate,
        legacyCreatedAt: transaction.legacyCreatedAt!,
        legacyUpdatedAt: transaction.legacyUpdatedAt!,
        rawRecord: transaction.rawRecord,
      },
    };
    const validatedEntry = validateLedgerEntry(
      entry,
      `entries.${transaction.legacyId}`,
    );
    if (!validatedEntry.ok) {
      planIssues.push(...validatedEntry.issues);
      continue;
    }
    plannedEntries.push(validatedEntry.value);
  }

  if (planIssues.length > 0) {
    return invalidResult(
      buildPreview(
        previewBase,
        { categoryCreates: 0, categoryReuses: 0, entryCreates: 0 },
        planIssues,
      ),
      planIssues,
    );
  }

  const preview = buildPreview(
    previewBase,
    {
      categoryCreates: plannedCategories.length,
      categoryReuses,
      entryCreates: plannedEntries.length,
    },
    [],
  );
  return {
    state: "ready",
    preview,
    plan: {
      sourceDocument: validatedSourceDocument.value,
      categories: plannedCategories,
      entries: plannedEntries,
    },
    issues: [],
  };
}

export function planLegacyImportFromText(
  text: string,
  request: LegacyImportRequest,
): LegacyPlanResult {
  const parsed = parseLegacyBackupTextForPlanning(text);
  if (parsed.backup !== undefined) {
    return planLegacyImport(parsed.backup, request);
  }
  if (parsed.raw !== undefined) {
    return planLegacyImportInternal(parsed.raw, request, parsed.issues);
  }
  return invalidResult(emptyPreview(parsed.issues), parsed.issues);
}
