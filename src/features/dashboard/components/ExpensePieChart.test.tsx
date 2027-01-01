import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import { ExpensePieChart } from "./ExpensePieChart";
import { CURRENCY_MASK } from "../../../services/utils/amountMask";
import type { Transaction } from "../../transactions/types";

const tooltipCapture: { formatter?: (value: number) => string } = {};

// Minimal recharts stand-ins so the sliced data can be asserted in jsdom
// without canvas/ResizeObserver.
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  PieChart: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  Pie: ({ data }: { data: Array<{ name: string; value: number }> }) => (
    <ul>
      {data.map((entry) => (
        <li key={entry.name}>{`${entry.name}:${entry.value}`}</li>
      ))}
    </ul>
  ),
  Cell: () => null,
  Tooltip: (props: { formatter?: (value: number) => string }) => {
    tooltipCapture.formatter = props.formatter;
    return null;
  },
}));

const makeTransaction = (
  overrides: Partial<Transaction>,
): Transaction => ({
  id: "transaction_test",
  date: "2025-01-01",
  description: "Synthetic",
  amount: 10,
  currency: "NGN",
  type: "debit",
  category: "Food",
  createdAt: "2025-01-01T00:00:00.000Z",
  updatedAt: "2025-01-01T00:00:00.000Z",
  ...overrides,
});

describe("ExpensePieChart", () => {
  it("filters to canonical categories and includes only debits", () => {
    render(
      <ExpensePieChart
        transactions={[
          makeTransaction({ id: "t1", category: "Hygiene", amount: 100 }),
          makeTransaction({ id: "t2", category: "Shopping", amount: 50 }),
          makeTransaction({
            id: "t3",
            category: "Food",
            amount: 25,
            type: "credit",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Hygiene:100")).toBeInTheDocument();
    expect(screen.queryByText(/Shopping/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Food/)).not.toBeInTheDocument();
  });

  it("masks tooltip amounts when hidden", () => {
    render(
      <ExpensePieChart
        transactions={[makeTransaction({ category: "Food", amount: 250 })]}
        hidden
      />,
    );

    expect(tooltipCapture.formatter?.(250)).toBe(CURRENCY_MASK);
  });
});
