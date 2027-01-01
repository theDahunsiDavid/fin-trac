import React, { useMemo } from "react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import type { Transaction } from "../../transactions/types";
import { LEGACY_CATEGORIES } from "../../../services/db/legacyCategories";
import { CURRENCY_MASK } from "../../../services/utils/amountMask";

interface ExpensePieChartProps {
  transactions: Transaction[];
  hidden?: boolean;
}

const COLORS = [
  "#86efac",
  "#93c5fd",
  "#fcd34d",
  "#fda4af",
  "#c4b5fd",
  "#67e8f9",
];

const VALID_CATEGORIES = LEGACY_CATEGORIES.map(({ name }) => name);

export const ExpensePieChart: React.FC<ExpensePieChartProps> = ({
  transactions,
  hidden = false,
}) => {
  const data = useMemo(() => {
    const expenses = transactions.filter(
      (t) => t.type === "debit" && VALID_CATEGORIES.includes(t.category),
    );
    const categoryTotals = expenses.reduce(
      (acc, t) => {
        acc[t.category] = (acc[t.category] || 0) + t.amount;
        return acc;
      },
      {} as Record<string, number>,
    );

    return Object.entries(categoryTotals)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [transactions]);

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-500">
        No expense data
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={300}>
      <PieChart>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          innerRadius={70}
          outerRadius={120}
          dataKey="value"
        >
          {data.map((_, index) => (
            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip
          // Slim the default white box: the stock styling (10px padding,
          // square corners) reads as a thick square over the tapped slice.
          contentStyle={{
            backgroundColor: "white",
            border: "1px solid #e5e7eb",
            borderRadius: 8,
            padding: "4px 8px",
            boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
          }}
          itemStyle={{
            padding: 0,
            color: "#111827",
            fontSize: 12,
          }}
          formatter={(value: number) =>
            hidden
              ? CURRENCY_MASK
              : new Intl.NumberFormat("en-NG", {
                  style: "currency",
                  currency: "NGN",
                }).format(value)
          }
        />
      </PieChart>
    </ResponsiveContainer>
  );
};
