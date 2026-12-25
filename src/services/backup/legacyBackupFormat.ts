import type { Category, Transaction } from "../../features/transactions/types";

export const LEGACY_BACKUP_FORMAT = "fintrac-legacy-backup";
export const LEGACY_BACKUP_VERSION = 1;
export const LEGACY_BACKUP_DATABASE_NAME = "FinTracDB";
export const LEGACY_BACKUP_DATABASE_VERSION = 1;

export interface LegacyBackupV1 {
  format: typeof LEGACY_BACKUP_FORMAT;
  version: typeof LEGACY_BACKUP_VERSION;
  exportedAt: string;
  database: {
    name: typeof LEGACY_BACKUP_DATABASE_NAME;
    version: typeof LEGACY_BACKUP_DATABASE_VERSION;
  };
  transactions: Transaction[];
  categories: Category[];
}

export interface CurrencySummary {
  currency: string;
  transactionCount: number;
  creditCount: number;
  debitCount: number;
  creditTotal: number;
  debitTotal: number;
}

export interface BackupSummary {
  transactionCount: number;
  categoryCount: number;
  currencies: CurrencySummary[];
}

export type BackupValidationResult =
  | { ok: true; backup: LegacyBackupV1 }
  | { ok: false; errors: string[] };

export type BackupParseResult = BackupValidationResult;

const MAX_ERRORS = 5;
const MAX_ID_IN_MESSAGE = 32;

const TRANSACTION_REQUIRED_KEYS = [
  "id",
  "date",
  "description",
  "amount",
  "currency",
  "type",
  "category",
  "createdAt",
  "updatedAt",
] as const;

const CATEGORY_REQUIRED_KEYS = ["id", "name", "color"] as const;

function compareIds(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeLabel(value: unknown): string {
  const text = typeof value === "string" ? value : String(value);
  const truncated =
    text.length > MAX_ID_IN_MESSAGE
      ? `${text.slice(0, MAX_ID_IN_MESSAGE)}…`
      : text;
  return truncated.replace(/[^\w .:@-]/g, "?");
}

/**
 * Validates a full ISO date-time with seconds and a required timezone
 * (`Z` or `±HH:MM`). Rejects rolled-over calendar dates and out-of-range
 * clock components instead of relying on `Date.parse`.
 */
export function isValidFullIsoDateTime(value: string): boolean {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-](\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;

  if (match[8] !== "Z") {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }

  return true;
}

function daysInMonth(year: number, month: number): number {
  const date = new Date(Date.UTC(year, month, 0));
  return date.getUTCDate();
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

export function createLegacyBackup(
  transactions: Transaction[],
  categories: Category[],
  now: Date = new Date(),
): LegacyBackupV1 {
  const sortedTransactions = [...transactions].sort(compareIds);
  const sortedCategories = [...categories].sort(compareIds);

  return {
    format: LEGACY_BACKUP_FORMAT,
    version: LEGACY_BACKUP_VERSION,
    exportedAt: now.toISOString(),
    database: {
      name: LEGACY_BACKUP_DATABASE_NAME,
      version: LEGACY_BACKUP_DATABASE_VERSION,
    },
    transactions: sortedTransactions,
    categories: sortedCategories,
  };
}

export function createBackupFilename(exportedAt: string): string {
  const date = new Date(exportedAt);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid export timestamp");
  }

  const stamp =
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}` +
    `${pad(date.getUTCMilliseconds(), 3)}Z`;

  return `fintrac-legacy-backup-${stamp}.json`;
}

export function getBackupSummary(
  transactions: Transaction[],
  categories: Category[],
): BackupSummary {
  const groups = new Map<string, CurrencySummary>();

  for (const transaction of transactions) {
    const currency = String(transaction.currency ?? "");
    let group = groups.get(currency);
    if (!group) {
      group = {
        currency,
        transactionCount: 0,
        creditCount: 0,
        debitCount: 0,
        creditTotal: 0,
        debitTotal: 0,
      };
      groups.set(currency, group);
    }

    group.transactionCount += 1;
    const amount =
      typeof transaction.amount === "number" && Number.isFinite(transaction.amount)
        ? transaction.amount
        : 0;

    if (transaction.type === "credit") {
      group.creditCount += 1;
      group.creditTotal += amount;
    } else if (transaction.type === "debit") {
      group.debitCount += 1;
      group.debitTotal += amount;
    }
  }

  const currencies = [...groups.values()].sort((a, b) =>
    a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0,
  );

  return {
    transactionCount: transactions.length,
    categoryCount: categories.length,
    currencies,
  };
}

export function parseLegacyBackup(text: string): BackupParseResult {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { ok: false, errors: ["The selected file is empty."] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      errors: ["The selected file is not valid JSON."],
    };
  }

  return validateLegacyBackup(parsed);
}

export function validateLegacyBackup(input: unknown): BackupValidationResult {
  const errors: string[] = [];
  const addError = (message: string) => {
    if (errors.length < MAX_ERRORS) errors.push(message);
  };

  if (!isPlainObject(input)) {
    return {
      ok: false,
      errors: ["Backup must be a JSON object."],
    };
  }

  const expectedEnvelopeKeys = [
    "format",
    "version",
    "exportedAt",
    "database",
    "transactions",
    "categories",
  ];
  const inputKeys = Object.keys(input);
  const extraEnvelopeKeys = inputKeys.filter(
    (key) => !expectedEnvelopeKeys.includes(key),
  );
  const missingEnvelopeKeys = expectedEnvelopeKeys.filter(
    (key) => !(key in input),
  );
  if (extraEnvelopeKeys.length > 0) {
    addError(
      `Backup has unexpected top-level field(s): ${extraEnvelopeKeys
        .slice(0, 3)
        .map(safeLabel)
        .join(", ")}.`,
    );
  }
  if (missingEnvelopeKeys.length > 0) {
    addError(
      `Backup is missing top-level field(s): ${missingEnvelopeKeys.join(", ")}.`,
    );
  }

  if (input.format !== LEGACY_BACKUP_FORMAT) {
    addError(
      "Unsupported backup format. Expected a FinTrac legacy backup (format \"fintrac-legacy-backup\").",
    );
  }

  if (input.version !== LEGACY_BACKUP_VERSION) {
    addError("Unsupported backup version. Only version 1 is supported.");
  }

  if (typeof input.exportedAt !== "string" || !isValidFullIsoDateTime(input.exportedAt)) {
    addError("Backup exportedAt must be a valid ISO date-time with timezone.");
  }

  if (!isPlainObject(input.database)) {
    addError("Backup database metadata must be an object.");
  } else {
    const database = input.database;
    const databaseKeys = Object.keys(database);
    const extraDatabaseKeys = databaseKeys.filter(
      (key) => key !== "name" && key !== "version",
    );
    const missingDatabaseKeys = ["name", "version"].filter(
      (key) => !(key in database),
    );
    if (extraDatabaseKeys.length > 0) {
      addError(
        `Backup database metadata has unexpected field(s): ${extraDatabaseKeys
          .slice(0, 3)
          .map(safeLabel)
          .join(", ")}.`,
      );
    }
    if (missingDatabaseKeys.length > 0) {
      addError(
        `Backup database metadata is missing field(s): ${missingDatabaseKeys.join(", ")}.`,
      );
    }
    if (database.name !== LEGACY_BACKUP_DATABASE_NAME) {
      addError(
        `Backup database name does not match ${LEGACY_BACKUP_DATABASE_NAME}.`,
      );
    }
    if (database.version !== LEGACY_BACKUP_DATABASE_VERSION) {
      addError(
        `Backup database version does not match ${LEGACY_BACKUP_DATABASE_VERSION}.`,
      );
    }
  }

  const transactions = input.transactions;
  const categories = input.categories;

  if (!Array.isArray(transactions)) {
    addError("Backup transactions must be an array.");
  }
  if (!Array.isArray(categories)) {
    addError("Backup categories must be an array.");
  }

  if (Array.isArray(transactions)) {
    validateTransactionList(transactions, addError);
  }
  if (Array.isArray(categories)) {
    validateCategoryList(categories, addError);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Return the original payload unchanged; unknown fields are preserved.
  return { ok: true, backup: input as unknown as LegacyBackupV1 };
}

function validateTransactionList(
  transactions: unknown[],
  addError: (message: string) => void,
): void {
  const seenIds = new Set<string>();

  transactions.forEach((record, index) => {
    const path = `transactions[${index}]`;
    if (!isPlainObject(record)) {
      addError(`${path} must be an object.`);
      return;
    }

    for (const key of TRANSACTION_REQUIRED_KEYS) {
      if (!(key in record)) {
        addError(`${path} is missing required field "${key}".`);
      }
    }

    const id = record.id;
    if (typeof id !== "string" || id.length === 0) {
      addError(`${path}.id must be a non-empty string.`);
    } else if (seenIds.has(id)) {
      addError(`${path}.id is a duplicate transaction ID: ${safeLabel(id)}.`);
    } else {
      seenIds.add(id);
    }

    for (const field of ["date", "createdAt", "updatedAt"] as const) {
      if (field in record) {
        const value = record[field];
        if (typeof value !== "string" || value.length === 0) {
          addError(`${path}.${field} must be a non-empty string.`);
        }
      }
    }

    for (const field of ["description", "currency", "category"] as const) {
      if (field in record && typeof record[field] !== "string") {
        addError(`${path}.${field} must be a string.`);
      }
    }

    if ("amount" in record) {
      const amount = record.amount;
      if (typeof amount !== "number" || !Number.isFinite(amount)) {
        addError(`${path}.amount must be a finite number.`);
      }
    }

    if ("type" in record && record.type !== "credit" && record.type !== "debit") {
      addError(`${path}.type must be "credit" or "debit".`);
    }

    if ("tags" in record && record.tags !== undefined) {
      const tags = record.tags;
      if (!Array.isArray(tags)) {
        addError(`${path}.tags must be an array of strings.`);
      } else {
        const hasNonString = tags.some((tag) => typeof tag !== "string");
        if (hasNonString) {
          addError(`${path}.tags must contain only strings.`);
        }
      }
    }
  });
}

function validateCategoryList(
  categories: unknown[],
  addError: (message: string) => void,
): void {
  const seenIds = new Set<string>();

  categories.forEach((record, index) => {
    const path = `categories[${index}]`;
    if (!isPlainObject(record)) {
      addError(`${path} must be an object.`);
      return;
    }

    for (const key of CATEGORY_REQUIRED_KEYS) {
      if (!(key in record)) {
        addError(`${path} is missing required field "${key}".`);
      }
    }

    const id = record.id;
    if (typeof id !== "string" || id.length === 0) {
      addError(`${path}.id must be a non-empty string.`);
    } else if (seenIds.has(id)) {
      addError(`${path}.id is a duplicate category ID: ${safeLabel(id)}.`);
    } else {
      seenIds.add(id);
    }

    for (const field of ["name", "color"] as const) {
      if (field in record && typeof record[field] !== "string") {
        addError(`${path}.${field} must be a string.`);
      }
    }

    for (const field of ["createdAt", "updatedAt"] as const) {
      if (field in record && record[field] !== undefined) {
        const value = record[field];
        if (typeof value !== "string" || value.length === 0) {
          addError(`${path}.${field} must be a non-empty string when present.`);
        }
      }
    }
  });
}
