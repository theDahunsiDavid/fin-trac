import { describe, expect, it } from "vitest";
import {
  planLegacyImport,
  planLegacyImportFromText,
  type LegacyImportIdFactory,
  type LegacyImportRequest,
} from "./planner";
import { validateLegacyBackupData } from "./legacyAdapter";
import type { AccessContext } from "../access";
import type { Category, FinancialAccount } from "../ownership";
import type { LedgerEntry } from "../ledger";
import type { SourceDocument } from "../ingestion";

const createdAt = "2025-01-01T00:00:00Z";
const recordedAt = "2025-03-01T12:00:00Z";
const exportedAt = "2025-03-01T00:00:00Z";

const ngnAccount: FinancialAccount = {
  id: "acct-ngn",
  ownerUserId: "u1",
  name: "GT Bank",
  kind: "bank",
  currency: "NGN",
  status: "active",
  createdAt,
};
const jpyAccount: FinancialAccount = {
  ...ngnAccount,
  id: "acct-jpy",
  name: "JPY Wallet",
  currency: "JPY",
};
const otherNgnAccount: FinancialAccount = {
  ...ngnAccount,
  id: "acct-other",
  name: "Other Bank",
};

function accessContext(
  accountList: FinancialAccount[] = [ngnAccount],
  actor = "u1",
): AccessContext {
  return {
    actorUserId: actor,
    workspaces: [],
    memberships: [],
    accounts: accountList,
    shares: [],
  };
}

function makeFactory(
  overrides: Partial<LegacyImportIdFactory> = {},
): LegacyImportIdFactory {
  return {
    sourceDocumentId: () => "doc-legacy-1",
    categoryId: (category) => `cat-${category.legacyId ?? category.name}`,
    entryId: (transaction) => `entry-${transaction.legacyId}`,
    ...overrides,
  };
}

function makeRequest(
  overrides: Partial<LegacyImportRequest> = {},
): LegacyImportRequest {
  const destinationAccount = overrides.destinationAccount ?? ngnAccount;
  return {
    actorUserId: "u1",
    destinationAccount,
    access: accessContext([destinationAccount]),
    existingSourceDocuments: [],
    existingCategories: [],
    existingEntries: [],
    fileFingerprint: "fp-1",
    idFactory: makeFactory(),
    recordedAt,
    ...overrides,
  };
}

function standardCategories(): Record<string, unknown>[] {
  return [
    {
      id: "legacy-cat-food",
      name: "Food",
      color: "bg-emerald-400",
      createdAt: "2025-01-01T00:00:00Z",
      legacyNote: "kept",
    },
    {
      id: "legacy-cat-income",
      name: "Income",
      color: "emerald-400",
    },
  ];
}

function standardTransactions(): Record<string, unknown>[] {
  return [
    {
      id: "legacy-tx-2",
      date: "2025-02-15",
      description: "Groceries",
      amount: 12345.5,
      currency: "NGN",
      type: "debit",
      category: "Food",
      tags: ["market"],
      createdAt: "2025-02-15T12:00:00Z",
      updatedAt: "2025-02-15T12:05:00Z",
      memo: "spices",
      nested: { keep: true },
    },
    {
      id: "legacy-tx-3",
      date: "2025-02-17",
      description: "Corner shop",
      amount: 5,
      currency: "NGN",
      type: "debit",
      category: "Groceries",
      createdAt: "2025-02-17T08:00:00Z",
      updatedAt: "2025-02-17T08:00:00Z",
    },
    {
      id: "legacy-tx-1",
      date: "2025-02-16T18:45:12.500+01:00",
      description: "Salary payment",
      amount: 250000.75,
      currency: "NGN",
      type: "credit",
      category: "Income",
      tags: ["salary"],
      createdAt: "2025-02-16T17:45:12.500Z",
      updatedAt: "2025-02-16T17:45:12.500Z",
    },
  ];
}

function rawBackup(
  overrides: {
    transactions?: unknown[];
    categories?: unknown[];
    exportedAt?: string;
  } = {},
): Record<string, unknown> {
  return {
    format: "fintrac-legacy-backup",
    version: 1,
    exportedAt: overrides.exportedAt ?? exportedAt,
    database: { name: "FinTracDB", version: 1 },
    transactions: overrides.transactions ?? standardTransactions(),
    categories: overrides.categories ?? standardCategories(),
  };
}

function planFromRaw(
  raw: Record<string, unknown>,
  request: LegacyImportRequest = makeRequest(),
) {
  const data = validateLegacyBackupData(raw);
  if (!data.ok) throw new Error("test backup fixture failed validation");
  return planLegacyImport(data.value, request);
}

function singleTransactionBackup(
  amount: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return rawBackup({
    categories: [],
    transactions: [
      {
        id: "legacy-tx-1",
        date: "2025-02-15",
        description: "Test",
        amount,
        currency: "NGN",
        type: "debit",
        category: "Food",
        createdAt: "2025-02-15T12:00:00Z",
        updatedAt: "2025-02-15T12:00:00Z",
        ...overrides,
      },
    ],
  });
}

function existingLegacyEntry(
  id: string,
  legacyTransactionId: string,
): LedgerEntry {
  return {
    id,
    accountId: "acct-ngn",
    kind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits: "100" },
    effectiveDate: "2025-01-05",
    description: "Old",
    recordedAt: "2025-01-05T00:00:00Z",
    createdBy: "u1",
    provenance: {
      kind: "legacy-backup",
      sourceDocumentId: "doc-old",
      legacyTransactionId,
      legacyCategoryName: "Food",
      legacyType: "debit",
      legacyDate: "2025-01-05",
      legacyCreatedAt: "2025-01-05T00:00:00Z",
      legacyUpdatedAt: "2025-01-05T00:00:00Z",
      rawRecord: { id: legacyTransactionId },
    },
  };
}

function existingManualEntry(id: string): LedgerEntry {
  return {
    id,
    accountId: "acct-ngn",
    kind: "expense",
    direction: "outflow",
    amount: { currency: "NGN", minorUnits: "100" },
    effectiveDate: "2025-01-05",
    description: "Existing",
    recordedAt: "2025-01-05T00:00:00Z",
    createdBy: "u1",
    provenance: { kind: "manual" },
  };
}

describe("legacy backup v1 planner", () => {
  it("produces a ready plan preserving raw fields, IDs, dates, and provenance", () => {
    const raw = rawBackup();
    const snapshot = JSON.parse(JSON.stringify(raw));
    const result = planFromRaw(raw);

    expect(result.state).toBe("ready");
    expect(result.issues).toEqual([]);
    expect(raw).toEqual(snapshot);
    expect(result.preview).toMatchObject({
      transactionCount: 3,
      categoryCount: 2,
      categoryCreates: 3,
      categoryReuses: 0,
      entryCreates: 3,
      issues: [],
      totalsByCurrency: [
        {
          currency: "NGN",
          transactionCount: 3,
          creditCount: 1,
          debitCount: 2,
          creditTotalMinorUnits: "25000075",
          debitTotalMinorUnits: "1235050",
        },
      ],
    });
    expect(result.preview.mappings).toEqual([
      {
        legacyTransactionId: "legacy-tx-1",
        legacyType: "credit",
        currency: "NGN",
        amountMinorUnits: "25000075",
        effectiveDate: "2025-02-16",
        occurredAt: "2025-02-16T18:45:12.500+01:00",
        categoryName: "Income",
        status: "planned",
        issueCodes: [],
      },
      {
        legacyTransactionId: "legacy-tx-2",
        legacyType: "debit",
        currency: "NGN",
        amountMinorUnits: "1234550",
        effectiveDate: "2025-02-15",
        categoryName: "Food",
        status: "planned",
        issueCodes: [],
      },
      {
        legacyTransactionId: "legacy-tx-3",
        legacyType: "debit",
        currency: "NGN",
        amountMinorUnits: "500",
        effectiveDate: "2025-02-17",
        categoryName: "Groceries",
        status: "planned",
        issueCodes: [],
      },
    ]);

    expect(result.plan?.sourceDocument).toEqual({
      id: "doc-legacy-1",
      ownerUserId: "u1",
      kind: "legacy-backup-v1",
      fileFingerprint: "fp-1",
      accountId: "acct-ngn",
      originalExportedAt: exportedAt,
      receivedAt: recordedAt,
      createdAt: recordedAt,
    });

    expect(result.plan?.categories.map((category) => category.name)).toEqual([
      "Food",
      "Income",
      "Groceries",
    ]);
    const food = result.plan?.categories[0];
    expect(food).toMatchObject({
      id: "cat-legacy-cat-food",
      ownerUserId: "u1",
      name: "Food",
      color: "bg-emerald-400",
      createdAt: "2025-01-01T00:00:00Z",
      provenance: {
        kind: "legacy-backup",
        sourceDocumentId: "doc-legacy-1",
        legacyCategoryId: "legacy-cat-food",
        rawRecord: standardCategories()[0],
      },
    });
    expect(food?.provenance?.kind === "legacy-backup" && food.provenance.rawRecord).toEqual(
      standardCategories()[0],
    );
    const income = result.plan?.categories[1];
    expect(income).toEqual({
      id: "cat-legacy-cat-income",
      ownerUserId: "u1",
      name: "Income",
      color: "emerald-400",
      provenance: {
        kind: "legacy-backup",
        sourceDocumentId: "doc-legacy-1",
        legacyCategoryId: "legacy-cat-income",
        rawRecord: standardCategories()[1],
      },
    });
    const implicit = result.plan?.categories[2];
    expect(implicit).toEqual({
      id: "cat-Groceries",
      ownerUserId: "u1",
      name: "Groceries",
    });

    const transactions = standardTransactions();
    expect(result.plan?.entries.map((entry) => entry.id)).toEqual([
      "entry-legacy-tx-1",
      "entry-legacy-tx-2",
      "entry-legacy-tx-3",
    ]);
    expect(result.plan?.entries[0]).toEqual({
      id: "entry-legacy-tx-1",
      accountId: "acct-ngn",
      kind: "income",
      direction: "inflow",
      amount: { currency: "NGN", minorUnits: "25000075" },
      effectiveDate: "2025-02-16",
      occurredAt: "2025-02-16T18:45:12.500+01:00",
      description: "Salary payment",
      categoryId: "cat-legacy-cat-income",
      tags: ["salary"],
      recordedAt,
      createdBy: "u1",
      provenance: {
        kind: "legacy-backup",
        sourceDocumentId: "doc-legacy-1",
        legacyTransactionId: "legacy-tx-1",
        legacyCategoryName: "Income",
        legacyCategoryId: "legacy-cat-income",
        legacyType: "credit",
        legacyDate: "2025-02-16T18:45:12.500+01:00",
        legacyCreatedAt: "2025-02-16T17:45:12.500Z",
        legacyUpdatedAt: "2025-02-16T17:45:12.500Z",
        rawRecord: transactions[2],
      },
    });
    expect(result.plan?.entries[1]).toMatchObject({
      id: "entry-legacy-tx-2",
      kind: "expense",
      direction: "outflow",
      amount: { currency: "NGN", minorUnits: "1234550" },
      effectiveDate: "2025-02-15",
      description: "Groceries",
      categoryId: "cat-legacy-cat-food",
      tags: ["market"],
      provenance: {
        kind: "legacy-backup",
        legacyTransactionId: "legacy-tx-2",
        legacyCategoryName: "Food",
        legacyCategoryId: "legacy-cat-food",
        legacyType: "debit",
        legacyDate: "2025-02-15",
        rawRecord: transactions[0],
      },
    });
    expect(result.plan?.entries[1]).not.toHaveProperty("occurredAt");
    expect(result.plan?.entries[2]).toMatchObject({
      id: "entry-legacy-tx-3",
      categoryId: "cat-Groceries",
      amount: { currency: "NGN", minorUnits: "500" },
      provenance: {
        kind: "legacy-backup",
        legacyCategoryName: "Groceries",
        legacyType: "debit",
        legacyDate: "2025-02-17",
      },
    });
    expect(result.plan?.entries[2]?.provenance.kind === "legacy-backup").toBe(true);
    if (
      result.plan?.entries[2] &&
      result.plan.entries[2].provenance.kind === "legacy-backup"
    ) {
      expect(result.plan.entries[2].provenance.legacyCategoryId).toBeUndefined();
      expect(result.plan.entries[2].provenance.rawRecord).toEqual(transactions[1]);
    }
    for (const entry of result.plan?.entries ?? []) {
      expect(entry).not.toHaveProperty("payeeId");
      expect(entry).not.toHaveProperty("timezone");
      expect(entry).not.toHaveProperty("postingDate");
      expect(entry).not.toHaveProperty("transferId");
      expect(entry).not.toHaveProperty("refundOfEntryId");
      expect(entry).not.toHaveProperty("linkedTransferId");
    }
  });

  it("rejects mixed-currency backups with exact per-currency preview totals", () => {
    const raw = rawBackup({
      categories: [],
      transactions: [
        {
          id: "tx-ngn",
          date: "2025-02-15",
          description: "Credit",
          amount: 100.5,
          currency: "NGN",
          type: "credit",
          category: "Food",
          createdAt: "2025-02-15T12:00:00Z",
          updatedAt: "2025-02-15T12:00:00Z",
        },
        {
          id: "tx-usd",
          date: "2025-02-16",
          description: "Debit",
          amount: 9.99,
          currency: "USD",
          type: "debit",
          category: "Food",
          createdAt: "2025-02-16T12:00:00Z",
          updatedAt: "2025-02-16T12:00:00Z",
        },
      ],
    });
    const result = planFromRaw(raw);
    expect(result.state).toBe("invalid");
    expect(result.plan).toBeUndefined();
    expect(result.preview.totalsByCurrency).toEqual([
      {
        currency: "NGN",
        transactionCount: 1,
        creditCount: 1,
        debitCount: 0,
        creditTotalMinorUnits: "10050",
        debitTotalMinorUnits: "0",
      },
      {
        currency: "USD",
        transactionCount: 1,
        creditCount: 0,
        debitCount: 1,
        creditTotalMinorUnits: "0",
        debitTotalMinorUnits: "999",
      },
    ]);
    expect(result.preview.mappings.map((item) => [item.legacyTransactionId, item.status])).toEqual([
      ["tx-ngn", "planned"],
      ["tx-usd", "rejected"],
    ]);
    expect(result.preview.mappings[1].issueCodes).toContain("currency-mismatch");
    expect(result.issues.some((issue) => issue.code === "currency-mismatch")).toBe(true);
    expect(result.preview.entryCreates).toBe(0);
  });

  it("rejects zero, negative, exponent, oversized, fractional-JPY, and float-artifact amounts", () => {
    const cases: {
      name: string;
      amount: unknown;
      currency?: string;
      account?: FinancialAccount;
      codes: string[];
    }[] = [
      { name: "zero", amount: 0, codes: ["invalid-legacy-amount"] },
      { name: "negative", amount: -5, codes: ["invalid-legacy-amount"] },
      { name: "exponent-small", amount: 1e-7, codes: ["invalid-legacy-amount"] },
      { name: "oversized", amount: 1e21, codes: ["invalid-legacy-amount"] },
      { name: "usd-precision", amount: 10.005, codes: ["amount-precision"] },
      { name: "float-artifact", amount: 0.1 + 0.2, codes: ["amount-precision"] },
      {
        name: "jpy-fraction",
        amount: 100.5,
        currency: "JPY",
        account: jpyAccount,
        codes: ["amount-precision"],
      },
    ];
    for (const testCase of cases) {
      const account = testCase.account ?? ngnAccount;
      const raw = singleTransactionBackup(testCase.amount, {
        ...(testCase.currency === undefined
          ? {}
          : { currency: testCase.currency }),
      });
      const result = planFromRaw(
        raw,
        makeRequest({ destinationAccount: account }),
      );
      expect(result.state, testCase.name).toBe("invalid");
      expect(result.plan, testCase.name).toBeUndefined();
      const codes = result.issues.map((issue) => issue.code);
      for (const code of testCase.codes) {
        expect(codes, testCase.name).toContain(code);
      }
    }
  });

  it("atomically rejects a whole file when one record is invalid", () => {
    const transactions = standardTransactions();
    transactions[0] = { ...transactions[0], amount: 0 };
    const result = planFromRaw(rawBackup({ transactions }));
    expect(result.state).toBe("invalid");
    expect(result.plan).toBeUndefined();
    expect(result.preview.entryCreates).toBe(0);
    expect(result.preview.categoryCreates).toBe(0);
    expect(result.preview.mappings.map((item) => item.status)).toEqual([
      "planned",
      "rejected",
      "planned",
    ]);
    expect(result.issues.some((issue) => issue.code === "invalid-legacy-amount")).toBe(
      true,
    );
  });

  it("rejects invalid dates, timestamps, and category names/colors/timestamps", () => {
    const badDate = planFromRaw(
      singleTransactionBackup(5, { date: "2025-02-30" }),
    );
    expect(badDate.state).toBe("invalid");

    const badCreated = planFromRaw(
      singleTransactionBackup(5, { createdAt: "2025-02-15" }),
    );
    expect(badCreated.state).toBe("invalid");

    const badCategoryName = planFromRaw(
      singleTransactionBackup(5, { category: "   " }),
    );
    expect(badCategoryName.state).toBe("invalid");

    const badColor = planFromRaw(
      rawBackup({
        categories: [
          {
            id: "legacy-cat-food",
            name: "Food",
            color: "   ",
          },
        ],
        transactions: standardTransactions().filter(
          (tx) => tx.category !== "Income" && tx.category !== "Groceries",
        ),
      }),
    );
    expect(badColor.state).toBe("invalid");
    expect(badColor.issues.some((issue) => issue.code === "invalid-category-color")).toBe(
      true,
    );

    const badCategoryTimestamp = planFromRaw(
      rawBackup({
        categories: [
          {
            id: "legacy-cat-food",
            name: "Food",
            color: "emerald-400",
            createdAt: "2025-01-01",
          },
        ],
        transactions: standardTransactions().filter(
          (tx) => tx.category !== "Income" && tx.category !== "Groceries",
        ),
      }),
    );
    expect(badCategoryTimestamp.state).toBe("invalid");
    expect(
      badCategoryTimestamp.issues.some((issue) => issue.code === "invalid-timestamp"),
    ).toBe(true);

    const duplicateNames = planFromRaw(
      rawBackup({
        categories: [
          { id: "cat-1", name: "Food", color: "emerald-400" },
          { id: "cat-2", name: "Food", color: "amber-400" },
        ],
        transactions: standardTransactions().filter(
          (tx) => tx.category === "Food",
        ),
      }),
    );
    expect(duplicateNames.state).toBe("invalid");
    expect(
      duplicateNames.issues.some(
        (issue) => issue.code === "legacy-category-name-conflict",
      ),
    ).toBe(true);
  });

  it("reuses owner categories by exact case-sensitive name and creates missing ones once", () => {
    const existingFood: Category = {
      id: "existing-food",
      ownerUserId: "u1",
      name: "Food",
      color: "rose-400",
    };
    const reused = planFromRaw(rawBackup(), makeRequest({
      existingCategories: [existingFood],
    }));
    expect(reused.state).toBe("ready");
    expect(reused.preview).toMatchObject({
      categoryCreates: 2,
      categoryReuses: 1,
      entryCreates: 3,
    });
    expect(reused.plan?.categories.map((category) => category.id)).toEqual([
      "cat-legacy-cat-income",
      "cat-Groceries",
    ]);
    expect(
      reused.plan?.entries.find((entry) => entry.id === "entry-legacy-tx-2")
        ?.categoryId,
    ).toBe("existing-food");

    const caseMismatch: Category = {
      id: "existing-food-lower",
      ownerUserId: "u1",
      name: "food",
    };
    const notReused = planFromRaw(rawBackup(), makeRequest({
      existingCategories: [caseMismatch],
    }));
    expect(notReused.state).toBe("ready");
    expect(notReused.preview.categoryReuses).toBe(0);
    expect(notReused.preview.categoryCreates).toBe(3);
  });

  it("handles same-file fingerprint no-op, foreign destination conflicts, and missing fingerprint", () => {
    const existingDoc: SourceDocument = {
      id: "doc-previous",
      ownerUserId: "u1",
      kind: "legacy-backup-v1",
      fileFingerprint: "fp-1",
      accountId: "acct-ngn",
      originalExportedAt: exportedAt,
      receivedAt: "2025-02-01T00:00:00Z",
      createdAt: "2025-02-01T00:00:00Z",
    };
    const noop = planFromRaw(rawBackup(), makeRequest({
      existingSourceDocuments: [existingDoc],
    }));
    expect(noop.state).toBe("noop");
    expect(noop.plan).toBeUndefined();
    expect(noop.issues).toEqual([]);
    expect(noop.preview).toMatchObject({
      transactionCount: 3,
      categoryCreates: 0,
      categoryReuses: 0,
      entryCreates: 0,
      issues: [],
    });
    expect(noop.preview.mappings.every((item) => item.status === "existing")).toBe(
      true,
    );

    const otherDestination = planFromRaw(
      rawBackup(),
      makeRequest({
        destinationAccount: otherNgnAccount,
        access: accessContext([otherNgnAccount]),
        existingSourceDocuments: [existingDoc],
      }),
    );
    expect(otherDestination.state).toBe("invalid");
    expect(otherDestination.plan).toBeUndefined();
    expect(
      otherDestination.issues.some(
        (issue) => issue.code === "fingerprint-used-elsewhere",
      ),
    ).toBe(true);

    const otherOwner: SourceDocument = { ...existingDoc, ownerUserId: "u2" };
    const foreignOwner = planFromRaw(
      rawBackup(),
      makeRequest({ existingSourceDocuments: [otherOwner] }),
    );
    expect(foreignOwner.state).toBe("invalid");
    expect(
      foreignOwner.issues.some(
        (issue) => issue.code === "fingerprint-used-elsewhere",
      ),
    ).toBe(true);

    const noFingerprint = planFromRaw(
      rawBackup(),
      makeRequest({
        fileFingerprint: undefined,
        existingSourceDocuments: [existingDoc],
      }),
    );
    expect(noFingerprint.state).toBe("ready");
    expect(noFingerprint.plan?.entries).toHaveLength(3);
  });

  it("rejects legacy ID collisions with existing provenance", () => {
    const entryCollision = planFromRaw(
      rawBackup(),
      makeRequest({
        existingEntries: [existingLegacyEntry("existing-entry", "legacy-tx-1")],
      }),
    );
    expect(entryCollision.state).toBe("invalid");
    expect(
      entryCollision.issues.some((issue) => issue.code === "legacy-id-conflict"),
    ).toBe(true);

    const existingCategory: Category = {
      id: "existing-cat",
      ownerUserId: "u1",
      name: "Old Food",
      provenance: {
        kind: "legacy-backup",
        sourceDocumentId: "doc-old",
        legacyCategoryId: "legacy-cat-food",
        rawRecord: {},
      },
    };
    const categoryCollision = planFromRaw(
      rawBackup(),
      makeRequest({ existingCategories: [existingCategory] }),
    );
    expect(categoryCollision.state).toBe("invalid");
    expect(
      categoryCollision.issues.some(
        (issue) => issue.code === "legacy-category-id-conflict",
      ),
    ).toBe(true);
  });

  it("rejects generated ID collisions with existing and generated IDs", () => {
    const existingDoc: SourceDocument = {
      id: "doc-legacy-1",
      ownerUserId: "u1",
      kind: "legacy-backup-v1",
      fileFingerprint: "other-fp",
      accountId: "acct-ngn",
      receivedAt: createdAt,
      createdAt,
    };
    const sourceDocCollision = planFromRaw(
      rawBackup(),
      makeRequest({ existingSourceDocuments: [existingDoc] }),
    );
    expect(sourceDocCollision.state).toBe("invalid");
    expect(
      sourceDocCollision.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);

    const entryCollision = planFromRaw(
      rawBackup(),
      makeRequest({
        existingEntries: [existingManualEntry("entry-legacy-tx-1")],
      }),
    );
    expect(entryCollision.state).toBe("invalid");
    expect(
      entryCollision.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);

    const existingCategory: Category = {
      id: "cat-legacy-cat-food",
      ownerUserId: "u1",
      name: "Other",
    };
    const categoryCollision = planFromRaw(
      rawBackup(),
      makeRequest({ existingCategories: [existingCategory] }),
    );
    expect(categoryCollision.state).toBe("invalid");
    expect(
      categoryCollision.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);

    const duplicateGenerated = planFromRaw(
      rawBackup(),
      makeRequest({
        idFactory: makeFactory({
          categoryId: () => "cat-same",
        }),
      }),
    );
    expect(duplicateGenerated.state).toBe("invalid");
    expect(
      duplicateGenerated.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);
  });

  it("requires owner-write access to the destination account", () => {
    const denied = planFromRaw(
      rawBackup(),
      makeRequest({ access: accessContext([]) }),
    );
    expect(denied.state).toBe("invalid");
    expect(denied.plan).toBeUndefined();
    expect(denied.issues.some((issue) => issue.code === "account-write-denied")).toBe(
      true,
    );

    const sharedRead = planFromRaw(
      rawBackup(),
      makeRequest({
        destinationAccount: { ...otherNgnAccount, ownerUserId: "u2" },
        access: accessContext([{ ...otherNgnAccount, ownerUserId: "u2" }]),
      }),
    );
    expect(sharedRead.state).toBe("invalid");
    expect(
      sharedRead.issues.some((issue) => issue.code === "account-write-denied"),
    ).toBe(true);
  });

  it("returns invalid previews without throwing for malformed structure or text", () => {
    expect(() =>
      planLegacyImportFromText("not-json", makeRequest()),
    ).not.toThrow();
    const malformedText = planLegacyImportFromText("not-json", makeRequest());
    expect(malformedText.state).toBe("invalid");
    expect(malformedText.plan).toBeUndefined();
    expect(malformedText.preview.transactionCount).toBe(0);
    expect(malformedText.issues.length).toBeGreaterThan(0);

    const missingEnvelope = planLegacyImportFromText(
      JSON.stringify({ format: "fintrac-legacy-backup", version: 1 }),
      makeRequest(),
    );
    expect(missingEnvelope.state).toBe("invalid");
    expect(missingEnvelope.issues.length).toBeGreaterThan(0);

    const malformedData = planLegacyImport(
      { exportedAt: "not-a-date", transactions: null, categories: [] } as never,
      makeRequest(),
    );
    expect(malformedData.state).toBe("invalid");
    expect(malformedData.plan).toBeUndefined();
    expect(malformedData.preview.transactionCount).toBe(0);
    expect(malformedData.issues.length).toBeGreaterThan(0);
  });

  it("is permutation deterministic and does not mutate inputs", () => {
    const forwardRaw = rawBackup();
    const reversedRaw = rawBackup({
      transactions: [...standardTransactions()].reverse(),
      categories: [...standardCategories()].reverse(),
    });
    const forwardSnapshot = JSON.parse(JSON.stringify(forwardRaw));
    const request = makeRequest();
    const forward = planFromRaw(forwardRaw, request);
    const reversed = planFromRaw(reversedRaw, request);
    expect(forward.state).toBe("ready");
    expect(reversed).toEqual(forward);
    expect(forwardRaw).toEqual(forwardSnapshot);
    expect(request.existingSourceDocuments).toEqual([]);
    expect(request.existingCategories).toEqual([]);
    expect(request.existingEntries).toEqual([]);
  });
});

describe("legacy planner regression hardening", () => {
  it("returns invalid without throwing for malformed access context elements", () => {
    const malformedAccessRequest = makeRequest({
      access: {
        actorUserId: "u1",
        accounts: [null],
        workspaces: [],
        memberships: [],
        shares: [],
      } as never,
    });
    expect(() => planFromRaw(rawBackup(), malformedAccessRequest)).not.toThrow();
    const result = planFromRaw(rawBackup(), malformedAccessRequest);
    expect(result.state).toBe("invalid");
    expect(result.plan).toBeUndefined();
    expect(result.preview.transactionCount).toBe(3);
    expect(result.preview.mappings).toHaveLength(3);
    expect(result.issues.length).toBeGreaterThan(0);

    const nullRequest = planLegacyImport(
      validateLegacyBackupData(rawBackup()).ok
        ? (validateLegacyBackupData(rawBackup()) as { ok: true; value: unknown }).value
        : null,
      null as never,
    );
    expect(nullRequest.state).toBe("invalid");
    expect(nullRequest.issues.length).toBeGreaterThan(0);
  });

  it("reserves destination account and access-context IDs against generated collisions", () => {
    const destinationIdCollision = planFromRaw(
      rawBackup(),
      makeRequest({
        idFactory: makeFactory({
          sourceDocumentId: () => "acct-ngn",
        }),
      }),
    );
    expect(destinationIdCollision.state).toBe("invalid");
    expect(
      destinationIdCollision.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);

    const workspace = {
      id: "ws-1",
      ownerUserId: "u1",
      name: "Home",
      reportingCurrency: "NGN",
      createdAt,
    };
    const workspaceIdCollision = planFromRaw(
      rawBackup(),
      makeRequest({
        access: {
          actorUserId: "u1",
          accounts: [ngnAccount],
          workspaces: [workspace],
          memberships: [],
          shares: [],
        },
        idFactory: makeFactory({
          categoryId: () => "ws-1",
        }),
      }),
    );
    expect(workspaceIdCollision.state).toBe("invalid");
    expect(
      workspaceIdCollision.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);
  });

  it("rejects a fingerprint that is used elsewhere even when the same destination also matches", () => {
    const sameDestination: SourceDocument = {
      id: "doc-prev",
      ownerUserId: "u1",
      kind: "legacy-backup-v1",
      fileFingerprint: "fp-1",
      accountId: "acct-ngn",
      originalExportedAt: exportedAt,
      receivedAt: createdAt,
      createdAt,
    };
    const elsewhere: SourceDocument = {
      id: "doc-foreign",
      ownerUserId: "u1",
      kind: "legacy-backup-v1",
      fileFingerprint: "fp-1",
      accountId: "acct-other",
      originalExportedAt: exportedAt,
      receivedAt: createdAt,
      createdAt,
    };
    const result = planFromRaw(
      rawBackup(),
      makeRequest({
        existingSourceDocuments: [sameDestination, elsewhere],
      }),
    );
    expect(result.state).toBe("invalid");
    expect(result.plan).toBeUndefined();
    expect(
      result.issues.some((issue) => issue.code === "fingerprint-used-elsewhere"),
    ).toBe(true);
  });

  it("computes partial previews for early envelope failures when records are analyzable", () => {
    const validData = validateLegacyBackupData(rawBackup());
    if (!validData.ok) throw new Error("fixture failed");
    const badExport = planLegacyImport(
      {
        exportedAt: "not-a-timestamp",
        transactions: standardTransactions(),
        categories: standardCategories(),
      },
      makeRequest(),
    );
    expect(badExport.state).toBe("invalid");
    expect(badExport.preview.transactionCount).toBe(3);
    expect(badExport.preview.categoryCount).toBe(2);
    expect(badExport.preview.mappings).toHaveLength(3);
    expect(badExport.preview.totalsByCurrency).toEqual([
      {
        currency: "NGN",
        transactionCount: 3,
        creditCount: 1,
        debitCount: 2,
        creditTotalMinorUnits: "25000075",
        debitTotalMinorUnits: "1235050",
      },
    ]);
    expect(badExport.issues.some((issue) => issue.code === "invalid-timestamp")).toBe(
      true,
    );

    const missingCategories = planLegacyImport(
      {
        exportedAt,
        transactions: validData.value.transactions as unknown[],
      },
      makeRequest(),
    );
    expect(missingCategories.state).toBe("invalid");
    expect(missingCategories.preview.transactionCount).toBe(3);
    expect(missingCategories.preview.categoryCount).toBe(0);
    expect(missingCategories.preview.mappings).toHaveLength(3);
    expect(
      missingCategories.issues.some(
        (issue) => issue.code === "invalid-backup",
      ),
    ).toBe(true);
  });

  it("does not alias unknown legacy record fields in planned raw records", () => {
    const raw = rawBackup();
    const data = validateLegacyBackupData(raw);
    if (!data.ok) throw new Error("fixture failed");
    const result = planLegacyImport(data.value, makeRequest());
    expect(result.state).toBe("ready");
    if (!result.plan) return;
    const entry = result.plan.entries.find(
      (item) => item.id === "entry-legacy-tx-2",
    );
    if (!entry || entry.provenance.kind !== "legacy-backup") {
      throw new Error("expected legacy entry");
    }
    const rawRecord = entry.provenance.rawRecord as {
      memo?: string;
      nested?: { keep?: boolean };
    };
    expect(rawRecord).toEqual({ ...standardTransactions()[0] });

    const rawTransaction = (raw.transactions as Record<string, unknown>[])[0];
    rawTransaction.memo = "mutated";
    (rawTransaction.nested as { keep: boolean }).keep = false;
    expect(rawRecord.memo).toBe("spices");
    expect(rawRecord.nested).toEqual({ keep: true });
  });
});

describe("legacy planner third-pass hardening", () => {
  it("reserves optional access categories and payees IDs", () => {
    const categoryCollision = planFromRaw(
      rawBackup(),
      makeRequest({
        access: {
          actorUserId: "u1",
          accounts: [ngnAccount],
          workspaces: [],
          memberships: [],
          shares: [],
          categories: [
            { id: "cat-access", ownerUserId: "u1", name: "Access Food" },
          ],
        },
        idFactory: makeFactory({
          categoryId: () => "cat-access",
        }),
      }),
    );
    expect(categoryCollision.state).toBe("invalid");
    expect(
      categoryCollision.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);

    const payeeCollision = planFromRaw(
      rawBackup(),
      makeRequest({
        access: {
          actorUserId: "u1",
          accounts: [ngnAccount],
          workspaces: [],
          memberships: [],
          shares: [],
          payees: [{ id: "pay-1", ownerUserId: "u1", name: "Market" }],
        },
        idFactory: makeFactory({
          entryId: () => "pay-1",
        }),
      }),
    );
    expect(payeeCollision.state).toBe("invalid");
    expect(
      payeeCollision.issues.some(
        (issue) => issue.code === "generated-id-collision",
      ),
    ).toBe(true);
  });

  it("returns partial previews for parseable text rejected by envelope validation", () => {
    const raw = rawBackup();
    raw.exportedAt = "not-a-timestamp";
    const result = planLegacyImportFromText(JSON.stringify(raw), makeRequest());
    expect(result.state).toBe("invalid");
    expect(result.plan).toBeUndefined();
    expect(result.preview.transactionCount).toBe(3);
    expect(result.preview.categoryCount).toBe(2);
    expect(result.preview.mappings).toHaveLength(3);
    expect(result.preview.totalsByCurrency).toEqual([
      {
        currency: "NGN",
        transactionCount: 3,
        creditCount: 1,
        debitCount: 2,
        creditTotalMinorUnits: "25000075",
        debitTotalMinorUnits: "1235050",
      },
    ]);
    expect(result.issues.length).toBeGreaterThan(0);

    const valid = planLegacyImportFromText(
      JSON.stringify(rawBackup()),
      makeRequest(),
    );
    expect(valid.state).toBe("ready");
    expect(valid.plan?.entries).toHaveLength(3);
  });
});
