import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SummaryCard } from "./SummaryCard";
import { CURRENCY_MASK, PERCENT_MASK } from "../services/utils/amountMask";

describe("SummaryCard", () => {
  it("formats currency and percentage values when visible", () => {
    const { rerender } = render(
      <SummaryCard
        title="Balance"
        value={1234}
        description="You have ₦1,234 available"
      />,
    );
    expect(screen.getByText("₦1,234")).toBeInTheDocument();

    rerender(
      <SummaryCard
        title="Savings Rate"
        value={12.3}
        description="You're saving 12.3% of your income"
        format="percentage"
      />,
    );
    expect(screen.getByText("12.3%")).toBeInTheDocument();
  });

  it("masks currency and percentage values when hidden", () => {
    const { rerender } = render(
      <SummaryCard
        title="Balance"
        value={1234}
        description={`You have ${CURRENCY_MASK} available`}
        hidden
      />,
    );
    expect(screen.getByText(CURRENCY_MASK)).toBeInTheDocument();
    expect(screen.queryByText(/1,234/)).not.toBeInTheDocument();

    rerender(
      <SummaryCard
        title="Savings Rate"
        value={12.3}
        description={`You're saving ${PERCENT_MASK} of your income`}
        format="percentage"
        hidden
      />,
    );
    expect(screen.getByText(PERCENT_MASK)).toBeInTheDocument();
    expect(screen.queryByText(/12\.3/)).not.toBeInTheDocument();
  });
});
