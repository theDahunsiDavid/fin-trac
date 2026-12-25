import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import App from "./App";
import { createLegacyBackup } from "./services/backup/legacyBackupFormat";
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
  SyncButton: ({ onSyncClick }: { onSyncClick: () => void }) => (
    <button type="button" onClick={onSyncClick}>
      Sync
    </button>
  ),
}));

vi.mock("./components/SyncControls", () => ({
  default: () => <div data-testid="sync-controls" />,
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

vi.mock("./hooks/useCouchDBSync", () => ({
  useCouchDBSync: vi.fn(),
}));

vi.mock("./services/sync/SyncConfig", () => ({
  syncConfig: {
    getConfig: () => null,
    isSyncEnabled: () => false,
    validateConfig: () => ({ valid: false, errors: ["No config"] }),
  },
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

  it("opens the backup modal from an independent toolbar button with sync disabled", async () => {
    const user = userEvent.setup();
    render(<App />);

    const backupButton = screen.getByRole("button", {
      name: "Backup & Restore",
    });
    expect(backupButton).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sync" }));
    expect(
      within(screen.getByTestId("sync-controls")).queryByRole("button", {
        name: "Backup & Restore",
      }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "×" }));

    await user.click(backupButton);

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
});
