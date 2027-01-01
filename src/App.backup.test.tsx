import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import App from "./App";
import { createLegacyBackup } from "./services/backup/legacyBackupFormat";
import { PRIVACY_MODE_STORAGE_KEY } from "./hooks/usePrivacyMode";
import {
  legacyCategories,
  legacyTransactions,
} from "./test/fixtures/legacyBackupFixtures";

const refreshTransactions = vi.fn();

vi.mock("./features/dashboard", () => ({
  DashboardChart: () => <div data-testid="dashboard-chart" />,
  ExpensePieChart: () => <div data-testid="expense-pie" />,
}));

vi.mock("./features/transactions", () => ({
  TransactionModal: () => null,
  FlyingBanknote: () => null,
}));

vi.mock("./components", () => ({
  Header: () => <div data-testid="header" />,
  SummaryCard: () => <div />,
  ChartCard: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DateRangeSelector: () => <div data-testid="date-range" />,
  PrivacyToggleButton: ({
    hidden,
    onToggle,
  }: {
    hidden: boolean;
    onToggle: () => void;
  }) => (
    <button
      type="button"
      aria-label={hidden ? "Show amounts" : "Hide amounts"}
      aria-pressed={hidden}
      onClick={onToggle}
    />
  ),
}));

vi.mock("./features/transactions/hooks/useTransactions", () => ({
  useTransactions: () => ({
    transactions: [],
    loading: false,
    addTransaction: vi.fn(),
    refreshTransactions,
  }),
}));

vi.mock("./hooks/useDateRangeFilter", () => ({
  useDateRangeFilter: (transactions: unknown[]) => ({
    filteredTransactions: transactions,
    dateRange: "all-time",
    setDateRange: vi.fn(),
    customRange: { from: "", to: "" },
    setCustomRange: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  Toaster: () => null,
  toast: vi.fn(),
}));

vi.mock("./services/backup/LegacyBackupService", () => ({
  getBackupOverview: vi.fn(),
  exportBackup: vi.fn(),
  restoreBackup: vi.fn(),
}));

import {
  getBackupOverview,
  restoreBackup,
} from "./services/backup/LegacyBackupService";

const getBackupOverviewMock = vi.mocked(getBackupOverview);
const restoreBackupMock = vi.mocked(restoreBackup);

const backup = createLegacyBackup(
  legacyTransactions,
  legacyCategories,
  new Date("2025-03-02T09:15:30.123Z"),
);

beforeAll(() => {
  if (typeof Blob.prototype.text !== "function") {
    Blob.prototype.text = function text(this: Blob): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    };
  }
});

describe("App backup wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getBackupOverviewMock.mockResolvedValue({
      transactionCount: 3,
      categoryCount: 2,
      currencies: [],
    });
    restoreBackupMock.mockResolvedValue({ transactions: 3, categories: 2 });
  });

  it("opens the backup modal directly from the toolbar without sync or debug controls", async () => {
    const user = userEvent.setup();
    render(<App />);

    const backupButton = screen.getByRole("button", {
      name: "Backup & Restore",
    });
    expect(backupButton).toBeInTheDocument();
    expect(screen.getByTestId("date-range")).toBeInTheDocument();

    // No sync or developer/debug controls anywhere in the rendered app.
    expect(screen.queryByRole("button", { name: /sync/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Developer Tools")).not.toBeInTheDocument();
    expect(screen.queryByText(/Test Network/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Show Debug Info/i)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/couchdb/i);

    await user.click(backupButton);

    expect(screen.queryByRole("heading", { name: /sync/i })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Backup & Restore" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/This backup file is not encrypted/i),
    ).toBeInTheDocument();
  });

  it("refreshes transactions after a restore and keeps success counts visible", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(
      screen.getByRole("button", { name: "Backup & Restore" }),
    );

    const input = screen.getByLabelText(/choose backup file/i);
    await user.upload(
      input,
      new File([JSON.stringify(backup)], "legacy.json", {
        type: "application/json",
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /restore into empty database/i }),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole("checkbox", { name: /I understand/i }));
    await user.click(
      screen.getByRole("button", { name: /restore into empty database/i }),
    );

    await waitFor(() => {
      expect(refreshTransactions).toHaveBeenCalledTimes(1);
    });
    expect(restoreBackupMock).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/Restored/i, { selector: "p" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("toggles the global privacy mask from the utility row", async () => {
    const user = userEvent.setup();
    localStorage.clear();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Hide amounts" }));

    expect(
      screen.getByRole("button", { name: "Show amounts" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(PRIVACY_MODE_STORAGE_KEY)).toBe("hidden");

    await user.click(screen.getByRole("button", { name: "Show amounts" }));

    expect(
      screen.getByRole("button", { name: "Hide amounts" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(localStorage.getItem(PRIVACY_MODE_STORAGE_KEY)).toBe("visible");
    localStorage.clear();
  });
});
