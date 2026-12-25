import { db } from "../db/db";
import type { Category, Transaction } from "../../features/transactions/types";
import {
  validateLegacyBackup,
  type LegacyBackupV1,
} from "../backup/legacyBackupFormat";

export interface BackupSnapshot {
  transactions: Transaction[];
  categories: Category[];
}

export interface RestoreCounts {
  transactions: number;
  categories: number;
}

export class DatabaseNotEmptyError extends Error {
  readonly transactionCount: number;
  readonly categoryCount: number;

  constructor(transactionCount: number, categoryCount: number) {
    super(
      `Restore requires an empty database, but found ${transactionCount} transaction(s) and ${categoryCount} category(ies). ` +
        "Use a fresh browser profile, or export and clear this data manually. This tool will not clear or merge existing data.",
    );
    this.name = "DatabaseNotEmptyError";
    this.transactionCount = transactionCount;
    this.categoryCount = categoryCount;
  }
}

export class InvalidBackupError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(
      errors.length > 0
        ? `Invalid backup: ${errors[0]}`
        : "Invalid backup payload.",
    );
    this.name = "InvalidBackupError";
    this.errors = errors;
  }
}

export class LegacyBackupRepository {
  async readSnapshot(): Promise<BackupSnapshot> {
    return await db.transaction(
      "r",
      db.transactions,
      db.categories,
      async () => {
        const [transactions, categories] = await Promise.all([
          db.transactions.toArray(),
          db.categories.toArray(),
        ]);
        return { transactions, categories };
      },
    );
  }

  async restoreEmpty(backup: LegacyBackupV1): Promise<RestoreCounts> {
    const validation = validateLegacyBackup(backup);
    if (!validation.ok) {
      throw new InvalidBackupError(validation.errors);
    }

    const validated = validation.backup;

    return await db.transaction(
      "rw",
      db.transactions,
      db.categories,
      async () => {
        const [transactionCount, categoryCount] = await Promise.all([
          db.transactions.count(),
          db.categories.count(),
        ]);

        if (transactionCount !== 0 || categoryCount !== 0) {
          throw new DatabaseNotEmptyError(transactionCount, categoryCount);
        }

        await db.transactions.bulkAdd(validated.transactions);
        await db.categories.bulkAdd(validated.categories);

        return {
          transactions: validated.transactions.length,
          categories: validated.categories.length,
        };
      },
    );
  }
}

export const legacyBackupRepository = new LegacyBackupRepository();
