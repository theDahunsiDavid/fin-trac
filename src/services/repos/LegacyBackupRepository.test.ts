import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { db } from "../db/db";
import {
  DatabaseNotEmptyError,
  InvalidBackupError,
  legacyBackupRepository,
  type LegacyBackupRepository as LegacyBackupRepositoryType,
} from "./LegacyBackupRepository";
import {
  createLegacyBackup,
  LEGACY_BACKUP_DATABASE_NAME,
  LEGACY_BACKUP_DATABASE_VERSION,
  type LegacyBackupV1,
} from "../backup/legacyBackupFormat";
import {
  legacyCategories,
  legacyTransactions,
} from "../../test/fixtures/legacyBackupFixtures";

const repository: LegacyBackupRepositoryType = legacyBackupRepository;

describe("LegacyBackupRepository", () => {
  beforeEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
  });

  afterEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
    vi.restoreAllMocks();
  });

  it("format database constants match the real Dexie database", () => {
    expect(db.name).toBe(LEGACY_BACKUP_DATABASE_NAME);
    expect(db.verno).toBe(LEGACY_BACKUP_DATABASE_VERSION);
  });

  it("readSnapshot returns both tables without altering them", async () => {
    await db.transactions.bulkAdd(legacyTransactions);
    await db.categories.bulkAdd(legacyCategories);

    const snapshot = await repository.readSnapshot();

    expect(snapshot.transactions).toHaveLength(legacyTransactions.length);
    expect(snapshot.categories).toHaveLength(legacyCategories.length);
    expect(
      [...snapshot.transactions].sort((a, b) => (a.id < b.id ? -1 : 1)),
    ).toEqual(
      [...legacyTransactions].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
    expect(await db.transactions.count()).toBe(legacyTransactions.length);
    expect(await db.categories.count()).toBe(legacyCategories.length);
  });

  it("restores exact records into an empty database", async () => {
    const backup = createLegacyBackup(legacyTransactions, legacyCategories);

    const counts = await repository.restoreEmpty(backup);

    expect(counts).toEqual({
      transactions: legacyTransactions.length,
      categories: legacyCategories.length,
    });

    const storedTransactions = await db.transactions.orderBy("id").toArray();
    const storedCategories = await db.categories.orderBy("id").toArray();
    const expectedTransactions = [...legacyTransactions].sort((a, b) =>
      a.id < b.id ? -1 : 1,
    );
    const expectedCategories = [...legacyCategories].sort((a, b) =>
      a.id < b.id ? -1 : 1,
    );

    expect(storedTransactions).toEqual(expectedTransactions);
    expect(storedCategories).toEqual(expectedCategories);

    const debit = storedTransactions.find((t) => t.id === "txn-ngn-debit-001");
    expect(debit?.date).toBe("2025-02-15");
    expect(debit?.amount).toBe(12345.5);
    const credit = storedTransactions.find(
      (t) => t.id === "txn-ngn-credit-002",
    );
    expect(credit?.date).toBe("2025-02-14T09:30:00.000Z");
    expect(credit?.tags).toEqual(["salary", "monthly"]);

    // No matching categories row was invented or required.
    expect(storedCategories.some((c) => c.name === "Groceries")).toBe(false);
  });

  it("restores an empty backup into an empty database", async () => {
    const backup = createLegacyBackup([], []);
    const counts = await repository.restoreEmpty(backup);
    expect(counts).toEqual({ transactions: 0, categories: 0 });
    expect(await db.transactions.count()).toBe(0);
    expect(await db.categories.count()).toBe(0);
  });

  it("rejects restore when only transactions exist and leaves them unchanged", async () => {
    await db.transactions.bulkAdd(legacyTransactions);
    const backup = createLegacyBackup(legacyTransactions, legacyCategories);

    await expect(repository.restoreEmpty(backup)).rejects.toBeInstanceOf(
      DatabaseNotEmptyError,
    );

    try {
      await repository.restoreEmpty(backup);
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(DatabaseNotEmptyError);
      const notEmpty = error as DatabaseNotEmptyError;
      expect(notEmpty.transactionCount).toBe(legacyTransactions.length);
      expect(notEmpty.categoryCount).toBe(0);
      expect(notEmpty.message).toMatch(/fresh browser profile/i);
    }

    expect(await db.transactions.count()).toBe(legacyTransactions.length);
    expect(await db.categories.count()).toBe(0);
  });

  it("rejects restore when only categories exist and leaves them unchanged", async () => {
    await db.categories.bulkAdd(legacyCategories);
    const backup = createLegacyBackup(legacyTransactions, legacyCategories);

    await expect(repository.restoreEmpty(backup)).rejects.toBeInstanceOf(
      DatabaseNotEmptyError,
    );
    expect(await db.categories.orderBy("id").toArray()).toEqual(
      [...legacyCategories].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
    expect(await db.transactions.count()).toBe(0);
  });

  it("rejects restore when both tables are non-empty and leaves them unchanged", async () => {
    await db.transactions.bulkAdd(legacyTransactions);
    await db.categories.bulkAdd(legacyCategories);
    const backup = createLegacyBackup(legacyTransactions, legacyCategories);

    await expect(repository.restoreEmpty(backup)).rejects.toMatchObject({
      name: "DatabaseNotEmptyError",
      transactionCount: legacyTransactions.length,
      categoryCount: legacyCategories.length,
    });

    expect(await db.transactions.count()).toBe(legacyTransactions.length);
    expect(await db.categories.count()).toBe(legacyCategories.length);
  });

  it("rejects an invalid payload before opening a write transaction", async () => {
    const invalid = {
      ...createLegacyBackup(legacyTransactions, legacyCategories),
      transactions: [{ ...legacyTransactions[0], amount: "nope" }],
    } as unknown as LegacyBackupV1;

    const transactionSpy = vi.spyOn(db, "transaction");

    await expect(repository.restoreEmpty(invalid)).rejects.toBeInstanceOf(
      InvalidBackupError,
    );
    expect(transactionSpy).not.toHaveBeenCalled();
    expect(await db.transactions.count()).toBe(0);
  });

  it("rolls back both tables when category insertion fails mid-transaction", async () => {
    const backup = createLegacyBackup(legacyTransactions, legacyCategories);
    let categoryCreates = 0;
    const failOnSecondCategory = () => {
      categoryCreates += 1;
      if (categoryCreates === 2) {
        throw new Error("simulated category insertion failure");
      }
    };
    db.categories.hook("creating", failOnSecondCategory);

    try {
      await expect(repository.restoreEmpty(backup)).rejects.toThrow();
      expect(categoryCreates).toBeGreaterThanOrEqual(2);
      expect(await db.transactions.count()).toBe(0);
      expect(await db.categories.count()).toBe(0);
    } finally {
      db.categories.hook.creating.unsubscribe(failOnSecondCategory);
    }
  });
});
