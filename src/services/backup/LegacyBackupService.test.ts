import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { db } from "../db/db";
import {
  exportBackup,
  getBackupOverview,
  restoreBackup,
} from "./LegacyBackupService";
import { createLegacyBackup } from "./legacyBackupFormat";
import {
  legacyCategories,
  legacyTransactions,
} from "../../test/fixtures/legacyBackupFixtures";
import type { Transaction } from "../../features/transactions/types";

vi.mock("./browserDownload", () => ({
  downloadJson: vi.fn(),
}));

import { downloadJson } from "./browserDownload";

const downloadJsonMock = vi.mocked(downloadJson);

describe("LegacyBackupService", () => {
  beforeEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
    downloadJsonMock.mockClear();
  });

  afterEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
    vi.restoreAllMocks();
  });

  it("getBackupOverview summarizes the current database", async () => {
    await db.transactions.bulkAdd(legacyTransactions);
    await db.categories.bulkAdd(legacyCategories);

    const overview = await getBackupOverview();
    expect(overview.transactionCount).toBe(legacyTransactions.length);
    expect(overview.categoryCount).toBe(legacyCategories.length);
    expect(overview.currencies.map((c) => c.currency)).toEqual(["NGN", "USD"]);
  });

  it("exports an empty database with both empty arrays", async () => {
    const result = await exportBackup();

    expect(result.filename).toMatch(
      /^fintrac-legacy-backup-\d{8}T\d{9}Z\.json$/,
    );
    expect(result.summary).toEqual({
      transactionCount: 0,
      categoryCount: 0,
      currencies: [],
    });
    expect(downloadJsonMock).toHaveBeenCalledTimes(1);

    const [filename, json] = downloadJsonMock.mock.calls[0];
    expect(filename).toBe(result.filename);
    const parsed = JSON.parse(json);
    expect(parsed.transactions).toEqual([]);
    expect(parsed.categories).toEqual([]);
    expect(parsed.exportedAt).toBe(result.exportedAt);
  });

  it("exports a populated database as a validated v1 envelope", async () => {
    await db.transactions.bulkAdd(legacyTransactions);
    await db.categories.bulkAdd(legacyCategories);

    const result = await exportBackup();

    expect(downloadJsonMock).toHaveBeenCalledTimes(1);
    const [filename, json] = downloadJsonMock.mock.calls[0];
    expect(filename).toBe(result.filename);

    const parsed = JSON.parse(json);
    expect(parsed.format).toBe("fintrac-legacy-backup");
    expect(parsed.version).toBe(1);
    expect(parsed.database).toEqual({ name: "FinTracDB", version: 1 });
    expect(parsed.transactions).toHaveLength(legacyTransactions.length);
    expect(parsed.categories).toHaveLength(legacyCategories.length);
    // Deterministic ID ordering and pretty printing.
    expect(parsed.transactions.map((t: Transaction) => t.id)).toEqual([
      "txn-ngn-credit-002",
      "txn-ngn-debit-001",
      "txn-usd-debit-003",
    ]);
    expect(json).toContain("\n  \"format\"");

    expect(result.summary).toEqual({
      transactionCount: 3,
      categoryCount: 2,
      currencies: [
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
      ],
    });
  });

  it("fails before download when stored data cannot produce a valid envelope", async () => {
    const broken = {
      ...legacyTransactions[0],
      id: "broken-record",
      amount: "not-a-number",
    } as unknown as Transaction;
    await db.transactions.add(broken);

    await expect(exportBackup()).rejects.toThrow();
    expect(downloadJsonMock).not.toHaveBeenCalled();
  });

  it("restoreBackup delegates to the repository", async () => {
    const backup = createLegacyBackup(legacyTransactions, legacyCategories);
    const counts = await restoreBackup(backup);

    expect(counts).toEqual({
      transactions: legacyTransactions.length,
      categories: legacyCategories.length,
    });
    expect(await db.transactions.count()).toBe(legacyTransactions.length);
    expect(await db.categories.count()).toBe(legacyCategories.length);
  });
});
