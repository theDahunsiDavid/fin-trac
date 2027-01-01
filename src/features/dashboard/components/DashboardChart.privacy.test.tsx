import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import React from "react";
import { DashboardChart } from "./DashboardChart";
import { CURRENCY_MASK } from "../../../services/utils/amountMask";
import type { Transaction } from "../../transactions/types";

const yAxisCapture: { tickFormatter?: (value: number) => string } = {};
const tooltipCapture: {
  content?: React.ReactElement<{ hidden?: boolean }>;
} = {};

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  LineChart: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  Line: () => null,
  XAxis: () => null,
  YAxis: (props: { tickFormatter?: (value: number) => string }) => {
    yAxisCapture.tickFormatter = props.tickFormatter;
    return null;
  },
  CartesianGrid: () => null,
  Tooltip: (props: { content?: React.ReactElement<{ hidden?: boolean }> }) => {
    tooltipCapture.content = props.content;
    return null;
  },
  ReferenceLine: () => null,
}));

const transactions: Transaction[] = [
  {
    id: "1",
    date: "2023-01-01",
    description: "Income",
    amount: 1000,
    currency: "NGN",
    type: "credit",
    category: "Salary",
    createdAt: "2023-01-01T00:00:00Z",
    updatedAt: "2023-01-01T00:00:00Z",
  },
];

describe("DashboardChart privacy masking", () => {
  it("masks y-axis ticks and tooltip when hidden", () => {
    render(<DashboardChart transactions={transactions} balance={1000} hidden />);

    expect(yAxisCapture.tickFormatter?.(1000)).toBe(CURRENCY_MASK);
    expect(tooltipCapture.content?.props.hidden).toBe(true);
  });

  it("formats y-axis ticks when visible", () => {
    render(<DashboardChart transactions={transactions} balance={1000} />);

    expect(yAxisCapture.tickFormatter?.(1000)).toBe("₦1K");
    expect(tooltipCapture.content?.props.hidden).toBe(false);
  });
});
