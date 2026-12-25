import { describe, it, expect } from "vitest";
import {
  createBackupFilename,
  createLegacyBackup,
  getBackupSummary,
  isValidFullIsoDateTime,
  parseLegacyBackup,
  validateLegacyBackup,
  LEGACY_BACKUP_FORMAT,
  LEGACY_BACKUP_VERSION,
  LEGACY_BACKUP_DATABASE_NAME,
  LEGACY_BACKUP_DATABASE_VERSION,
  type LegacyBackupV1,
} from "./legacyBackupFormat";
import type { Category, Transaction } from "../../features/transactions/types";
import {
  legacyCategories,
  legacyTransactions,
} from "../../test/fixtures/legacyBackupFixtures";

function validBackup(
  overrides: Partial<LegacyBackupV1> = {},
): LegacyBackupV1 {
  return {
    ...createLegacyBackup(legacyTransactions, legacyCategories),
    ...overrides,
  };
}

describe("legacyBackupFormat", () => {
  describe("createLegacyBackup and round trip", () => {
    it("creates a complete v1 envelope and round trips every field exactly", () => {
      const backup = createLegacyBackup(
        legacyTransactions,
        legacyCategories,
        new Date("2025-03-02T09:15:30.123Z"),
      );

      expect(backup.format).toBe(LEGACY_BACKUP_FORMAT);
      expect(backup.version).toBe(LEGACY_BACKUP_VERSION);
      expect(backup.database).toEqual({
        name: LEGACY_BACKUP_DATABASE_NAME,
        version: LEGACY_BACKUP_DATABASE_VERSION,
      });
      expect(backup.exportedAt).toBe("2025-03-02T09:15:30.123Z");

      const json = JSON.stringify(backup, null, 2);
      const parsed = parseLegacyBackup(json);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;

      expect(parsed.backup).toEqual(backup);

      // Exact legacy date strings are preserved.
      const restoredById = new Map(
        parsed.backup.transactions.map((t) => [t.id, t]),
      );
      expect(restoredById.get("txn-ngn-debit-001")?.date).toBe("2025-02-15");
      expect(restoredById.get("txn-ngn-credit-002")?.date).toBe(
        "2025-02-14T09:30:00.000Z",
      );
      expect(restoredById.get("txn-usd-debit-003")?.date).toBe(
        "2025-02-16T18:45:12.500+01:00",
      );
      expect(restoredById.get("txn-ngn-credit-002")?.tags).toEqual([
        "salary",
        "monthly",
      ]);
      expect(restoredById.get("txn-ngn-debit-001")?.tags).toBeUndefined();

      const restoredCategories = new Map(
        parsed.backup.categories.map((c) => [c.id, c]),
      );
      expect(restoredCategories.get("cat-food-001")?.createdAt).toBe(
        "2025-01-01T00:00:00.000Z",
      );
      expect(restoredCategories.get("cat-income-002")?.createdAt).toBeUndefined();
    });

    it("creates and validates an empty backup", () => {
      const backup = createLegacyBackup([], [], new Date("2025-03-02T09:15:30.123Z"));
      expect(backup.transactions).toEqual([]);
      expect(backup.categories).toEqual([]);

      const parsed = parseLegacyBackup(JSON.stringify(backup));
      expect(parsed.ok).toBe(true);

      const summary = getBackupSummary(backup.transactions, backup.categories);
      expect(summary).toEqual({
        transactionCount: 0,
        categoryCount: 0,
        currencies: [],
      });
    });

    it("sorts by ID with code-unit comparison without mutating inputs", () => {
      const transactions = [...legacyTransactions].reverse();
      const categories = [...legacyCategories].reverse();
      const transactionsSnapshot = structuredClone(transactions);
      const categoriesSnapshot = structuredClone(categories);

      const first = createLegacyBackup(transactions, categories);
      const second = createLegacyBackup(
        [...transactions].sort((a, b) => (a.id > b.id ? 1 : -1)),
        [...categories].sort((a, b) => (a.id > b.id ? 1 : -1)),
      );

      expect(first.transactions.map((t) => t.id)).toEqual([
        "txn-ngn-credit-002",
        "txn-ngn-debit-001",
        "txn-usd-debit-003",
      ]);
      expect(first.categories.map((c) => c.id)).toEqual([
        "cat-food-001",
        "cat-income-002",
      ]);
      expect(second.transactions.map((t) => t.id)).toEqual(
        first.transactions.map((t) => t.id),
      );
      expect(second.categories.map((c) => c.id)).toEqual(
        first.categories.map((c) => c.id),
      );
      expect(transactions).toEqual(transactionsSnapshot);
      expect(categories).toEqual(categoriesSnapshot);
    });
  });

  describe("getBackupSummary", () => {
    it("computes counts and credit/debit totals per currency deterministically", () => {
      const summary = getBackupSummary(legacyTransactions, legacyCategories);

      expect(summary.transactionCount).toBe(3);
      expect(summary.categoryCount).toBe(2);
      expect(summary.currencies).toEqual([
        {
          currency: "NGN",
          transactionCount: 2,
          creditCount: 1,
          debitCount: 1,
          creditTotal: 250000.75,
          debitTotal: 12345.5,
        },
        {
          currency: "USD",
          transactionCount: 1,
          creditCount: 0,
          debitCount: 1,
          creditTotal: 0,
          debitTotal: 9.99,
        },
      ]);
    });

    it("groups by exact currency string and does not alter values", () => {
      const transactions: Transaction[] = [
        {
          ...legacyTransactions[1],
          id: "a",
          currency: "ngn",
          amount: 1.25,
        },
        {
          ...legacyTransactions[1],
          id: "b",
          currency: "NGN",
          amount: 2.5,
        },
      ];
      const snapshot = structuredClone(transactions);
      const summary = getBackupSummary(transactions, []);

      expect(summary.currencies.map((g) => g.currency)).toEqual(["NGN", "ngn"]);
      expect(summary.currencies[0].debitTotal).toBe(2.5);
      expect(summary.currencies[1].debitTotal).toBe(1.25);
      expect(transactions).toEqual(snapshot);
    });
  });

  describe("createBackupFilename", () => {
    it("is deterministic UTC and has no locale-dependent characters", () => {
      const filename = createBackupFilename("2025-03-02T09:15:30.123Z");
      expect(filename).toBe("fintrac-legacy-backup-20250302T091530123Z.json");
    });

    it("converts offsets to UTC", () => {
      expect(createBackupFilename("2025-03-02T10:15:30.005+01:00")).toBe(
        "fintrac-legacy-backup-20250302T091530005Z.json",
      );
    });

    it("matches the timestamp created by createLegacyBackup", () => {
      const now = new Date("2025-03-02T09:15:30.123Z");
      const backup = createLegacyBackup([], [], now);
      expect(createBackupFilename(backup.exportedAt)).toBe(
        "fintrac-legacy-backup-20250302T091530123Z.json",
      );
    });
  });

  describe("isValidFullIsoDateTime", () => {
    it("accepts UTC and offset date-times", () => {
      expect(isValidFullIsoDateTime("2025-03-02T09:15:30Z")).toBe(true);
      expect(isValidFullIsoDateTime("2025-03-02T09:15:30.123Z")).toBe(true);
      expect(isValidFullIsoDateTime("2025-03-02T09:15:30+01:00")).toBe(true);
    });

    it("rejects impossible dates, missing timezone, and date-only", () => {
      expect(isValidFullIsoDateTime("2025-02-30T09:15:30Z")).toBe(false);
      expect(isValidFullIsoDateTime("2025-03-02T09:15:30")).toBe(false);
      expect(isValidFullIsoDateTime("2025-03-02")).toBe(false);
      expect(isValidFullIsoDateTime("2025-03-02T25:15:30Z")).toBe(false);
    });
  });

  describe("parseLegacyBackup", () => {
    it("reports empty input and malformed JSON separately", () => {
      const empty = parseLegacyBackup("   ");
      expect(empty.ok).toBe(false);

      const malformed = parseLegacyBackup("{not json");
      expect(malformed.ok).toBe(false);
      if (!malformed.ok) {
        expect(malformed.errors[0]).toMatch(/not valid JSON/i);
      }
    });
  });

  describe("validateLegacyBackup rejections", () => {
    it("rejects non-object and array payloads", () => {
      for (const input of [null, [], "text", 42]) {
        expect(validateLegacyBackup(input).ok).toBe(false);
      }
    });

    it("rejects wrong format, version, and database metadata", () => {
      expect(
        validateLegacyBackup({ ...validBackup(), format: "other" }).ok,
      ).toBe(false);
      expect(validateLegacyBackup({ ...validBackup(), version: 2 }).ok).toBe(
        false,
      );
      expect(validateLegacyBackup({ ...validBackup(), version: "1" }).ok).toBe(
        false,
      );
      expect(
        validateLegacyBackup({
          ...validBackup(),
          database: { name: "OtherDB", version: 1 },
        }).ok,
      ).toBe(false);
      expect(
        validateLegacyBackup({
          ...validBackup(),
          database: { name: "FinTracDB", version: 2 },
        }).ok,
      ).toBe(false);
      expect(
        validateLegacyBackup({ ...validBackup(), database: "FinTracDB" }).ok,
      ).toBe(false);
    });

    it("rejects missing and extra envelope keys", () => {
      const backup = validBackup();
      const missing = { ...backup } as Record<string, unknown>;
      delete missing.exportedAt;
      expect(validateLegacyBackup(missing).ok).toBe(false);

      expect(
        validateLegacyBackup({ ...backup, summary: { total: 1 } }).ok,
      ).toBe(false);

      expect(
        validateLegacyBackup({
          ...backup,
          database: { ...backup.database, extra: true },
        }).ok,
      ).toBe(false);
    });

    it("rejects invalid exportedAt and non-array tables", () => {
      expect(validateLegacyBackup({ ...validBackup(), exportedAt: "2025-03-02" }).ok).toBe(
        false,
      );
      expect(validateLegacyBackup({ ...validBackup(), transactions: {} }).ok).toBe(
        false,
      );
      expect(validateLegacyBackup({ ...validBackup(), categories: null }).ok).toBe(
        false,
      );
    });

    it("rejects invalid transaction records and duplicate IDs", () => {
      const backup = validBackup();
      const transaction = legacyTransactions[0];

      const cases: unknown[] = [
        null,
        { ...transaction, id: "" },
        { ...transaction, id: 123 },
        { ...transaction, amount: "100" },
        { ...transaction, amount: Number.NaN },
        { ...transaction, amount: Number.POSITIVE_INFINITY },
        { ...transaction, type: "transfer" },
        { ...transaction, tags: "salary" },
        { ...transaction, tags: null },
        { ...transaction, tags: ["ok", 42] },
        { ...transaction, description: 5 },
        { ...transaction, currency: null },
        { ...transaction, category: 5 },
        { ...transaction, date: "" },
        { ...transaction, createdAt: 123 },
        { ...transaction, updatedAt: "" },
        (() => {
          const missing = { ...transaction } as Record<string, unknown>;
          delete missing.date;
          return missing;
        })(),
      ];

      for (const bad of cases) {
        const result = validateLegacyBackup({
          ...backup,
          transactions: [bad],
        });
        expect(result.ok).toBe(false);
      }

      const duplicate = validateLegacyBackup({
        ...backup,
        transactions: [transaction, { ...transaction, description: "dup" }],
      });
      expect(duplicate.ok).toBe(false);
      if (!duplicate.ok) {
        expect(duplicate.errors.join(" ")).toMatch(/duplicate transaction ID/i);
      }
    });

    it("rejects invalid category records and duplicate IDs", () => {
      const backup = validBackup();
      const category = legacyCategories[1];

      const cases: unknown[] = [
        null,
        { ...category, id: "" },
        { ...category, name: 5 },
        { ...category, color: null },
        { ...category, createdAt: 123 },
        { ...category, updatedAt: "" },
        (() => {
          const missing = { ...category } as Record<string, unknown>;
          delete missing.name;
          return missing;
        })(),
      ];

      for (const bad of cases) {
        expect(
          validateLegacyBackup({ ...backup, categories: [bad] }).ok,
        ).toBe(false);
      }

      const duplicate = validateLegacyBackup({
        ...backup,
        categories: [category, { ...category, name: "Other" }],
      });
      expect(duplicate.ok).toBe(false);
      if (!duplicate.ok) {
        expect(duplicate.errors.join(" ")).toMatch(/duplicate category ID/i);
      }
    });

    it("bounds errors to at most five and includes field paths", () => {
      const backup = validBackup();
      const result = validateLegacyBackup({
        ...backup,
        transactions: [
          { ...legacyTransactions[0], amount: "x", type: "x" },
          { ...legacyTransactions[1], amount: "x", type: "x" },
        ],
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.length).toBeLessThanOrEqual(5);
        expect(result.errors.join(" ")).toMatch(/transactions\[\d\]\./);
      }
    });
  });

  describe("validateLegacyBackup acceptance", () => {
    it("accepts the same ID once in each table, duplicate category names, and category independence", () => {
      const transaction = { ...legacyTransactions[1], id: "shared-id", category: "NoSuchCategory" };
      const categories: Category[] = [
        { ...legacyCategories[0], id: "cat-1", name: "Food" },
        { ...legacyCategories[0], id: "shared-id", name: "Food" },
      ];
      const result = validateLegacyBackup({
        ...validBackup(),
        transactions: [transaction],
        categories,
      });
      expect(result.ok).toBe(true);
    });

    it("accepts amount zero/negative and unknown fields, preserving them", () => {
      const extra = {
        ...legacyTransactions[1],
        id: "legacy-extra",
        amount: 0,
        peeAcc: "old-account",
      };
      const result = validateLegacyBackup({
        ...validBackup(),
        transactions: [extra, { ...legacyTransactions[0], amount: -5 }],
        categories: [{ ...legacyCategories[0], extra: true }],
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect((result.backup.transactions[0] as unknown as Record<string, unknown>).peeAcc).toBe(
          "old-account",
        );
      }
    });

    it("accepts legacy date forms and arbitrary non-empty date strings", () => {
      const backup = validBackup();
      const transactions = [
        { ...legacyTransactions[1], id: "date-only", date: "2025-02-15" },
        {
          ...legacyTransactions[1],
          id: "full-z",
          date: "2025-02-15T10:20:30.000Z",
        },
        {
          ...legacyTransactions[1],
          id: "offset",
          date: "2025-02-15T10:20:30+01:00",
        },
      ];
      expect(
        validateLegacyBackup({ ...backup, transactions }).ok,
      ).toBe(true);
    });

    it("rejects non-string legacy date values", () => {
      expect(
        validateLegacyBackup({
          ...validBackup(),
          transactions: [{ ...legacyTransactions[0], date: 20250215 }],
        }).ok,
      ).toBe(false);
    });
  });
});
