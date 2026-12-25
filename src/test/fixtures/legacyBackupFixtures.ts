import type { Category, Transaction } from "../../features/transactions/types";

/**
 * Realistic legacy records shared by backup tests. IDs are deliberately
 * unsorted so ordering behavior is exercised.
 */
export const legacyTransactions: Transaction[] = [
  {
    id: "txn-ngn-credit-002",
    date: "2025-02-14T09:30:00.000Z",
    description: "Salary payment",
    amount: 250000.75,
    currency: "NGN",
    type: "credit",
    category: "Income",
    tags: ["salary", "monthly"],
    createdAt: "2025-02-14T09:30:00.000Z",
    updatedAt: "2025-02-14T09:30:00.000Z",
  },
  {
    id: "txn-ngn-debit-001",
    date: "2025-02-15",
    description: "Market groceries",
    amount: 12345.5,
    currency: "NGN",
    type: "debit",
    // Category string intentionally has no matching row in `categories`.
    category: "Groceries",
    createdAt: "2025-02-15T12:00:00.000Z",
    updatedAt: "2025-02-15T12:05:00.000Z",
  },
  {
    id: "txn-usd-debit-003",
    date: "2025-02-16T18:45:12.500+01:00",
    description: "Online subscription",
    amount: 9.99,
    currency: "USD",
    type: "debit",
    category: "Subscriptions",
    createdAt: "2025-02-16T17:45:12.500Z",
    updatedAt: "2025-02-16T17:45:12.500Z",
  },
];

export const legacyCategories: Category[] = [
  {
    id: "cat-income-002",
    name: "Income",
    color: "bg-emerald-400",
  },
  {
    id: "cat-food-001",
    name: "Food",
    color: "bg-amber-400",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-02T00:00:00.000Z",
  },
];
