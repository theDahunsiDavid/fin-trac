import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { RepositoryFactory } from "./RepositoryFactory";
import { db } from "../db/db";

describe("RepositoryFactory", () => {
  beforeEach(() => {
    RepositoryFactory.reset();
  });

  afterEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
    RepositoryFactory.reset();
  });

  it("uses Dexie as the only implementation", () => {
    expect(RepositoryFactory.getImplementation()).toBe("dexie");
  });

  it("caches repository instances and resets them", () => {
    const firstTransactionRepo = RepositoryFactory.getTransactionRepository();
    const secondTransactionRepo = RepositoryFactory.getTransactionRepository();
    expect(secondTransactionRepo).toBe(firstTransactionRepo);

    const firstCategoryRepo = RepositoryFactory.getCategoryRepository();
    const secondCategoryRepo = RepositoryFactory.getCategoryRepository();
    expect(secondCategoryRepo).toBe(firstCategoryRepo);

    RepositoryFactory.reset();
    expect(RepositoryFactory.getTransactionRepository()).not.toBe(
      firstTransactionRepo,
    );
    expect(RepositoryFactory.getCategoryRepository()).not.toBe(firstCategoryRepo);
  });

  it("returns implementation info without an environment variable field", async () => {
    const info = await RepositoryFactory.getImplementationInfo();

    expect(info.current).toBe("dexie");
    expect(info.available).toEqual(["dexie"]);
    expect(info).not.toHaveProperty("environmentVariable");
    expect(info.transactionRepository).toMatchObject({
      name: "fintrac-dexie",
      totalTransactions: 0,
      implementation: "dexie",
    });
  });
});
