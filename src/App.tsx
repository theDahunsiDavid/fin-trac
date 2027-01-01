import { useState, useEffect } from "react";
import { TransactionModal } from "./features/transactions";
import { FlyingBanknote } from "./features/transactions";
import type { DebitFlightPayload } from "./features/transactions";
import { DashboardChart, ExpensePieChart } from "./features/dashboard";
import {
  Header,
  SummaryCard,
  ChartCard,
  DateRangeSelector,
  PrivacyToggleButton,
} from "./components";

import { BackupButton, BackupModal } from "./features/backup";
import { useTransactions } from "./features/transactions/hooks/useTransactions";
import type { Transaction } from "./features/transactions/types";
import { useDateRangeFilter } from "./hooks/useDateRangeFilter";
import { usePrivacyMode } from "./hooks/usePrivacyMode";
import { CURRENCY_MASK, PERCENT_MASK } from "./services/utils/amountMask";
import { Toaster } from "sonner";
import { scheduleDebitToast } from "./features/transactions/utils";

/**
 * Main application component for FinTrac.
 *
 * This component serves as the root of the React app, orchestrating the main UI sections for dashboard visualization and modal-based transaction entry. It manages modal state, integrates feature modules, and serves as the single source of truth for transaction data across all components.
 *
 * Assumptions:
 * - Feature components (TransactionModal, DashboardChart) are properly exported.
 * - Tailwind CSS classes are available for styling.
 * - useTransactions hook provides transactions data and addTransaction function.
 *
 * Edge cases:
 * - Renders empty sections if components fail to load.
 * - Layout is responsive but assumes standard screen sizes.
 * - Modal state is managed locally for transaction entry.
 * - Shows loading state while transactions are being fetched.
 *
 * Connections:
 * - Manages TransactionModal state and passes handlers to Header.
 * - Imports and renders DashboardChart with transaction data.
 * - Uses useTransactions hook to maintain single source of truth for data.
 * - Mounted by main.tsx as the app's entry point.
 */
function App() {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [transactionType, setTransactionType] = useState<"credit" | "debit">(
    "debit",
  );
  // "Money flying away" celebration for successful debits; rendered at the root
  // because the transaction modal unmounts on success.
  const [debitFlight, setDebitFlight] = useState<DebitFlightPayload | null>(
    null,
  );
  const { amountsHidden, toggleAmountsHidden } = usePrivacyMode();

  // Single source of truth for transaction data
  const {
    transactions,
    loading,
    addTransaction: addTransactionHook,
    refreshTransactions,
  } = useTransactions();

  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  useEffect(() => {
    if (!loading) setHasLoadedOnce(true);
  }, [loading]);

  // Date range filtering
  const {
    filteredTransactions,
    dateRange,
    setDateRange,
    customRange,
    setCustomRange,
  } = useDateRangeFilter(transactions);

  // Calculate dashboard data from filtered transactions
  const balance = filteredTransactions.reduce((total, transaction) => {
    return transaction.type === "credit"
      ? total + transaction.amount
      : total - transaction.amount;
  }, 0);

  const totalExpenses = filteredTransactions
    .filter((t) => t.type === "debit")
    .reduce((sum, t) => sum + t.amount, 0);

  const totalIncome = filteredTransactions
    .filter((t) => t.type === "credit")
    .reduce((sum, t) => sum + t.amount, 0);

  const savingsRate =
    totalIncome > 0 ? ((totalIncome - totalExpenses) / totalIncome) * 100 : 0;

  const currencyText = (amount: number) =>
    amountsHidden
      ? CURRENCY_MASK
      : new Intl.NumberFormat("en-NG", {
          style: "currency",
          currency: "NGN",
        }).format(amount);

  const percentText = (percent: number) =>
    amountsHidden ? PERCENT_MASK : `${percent.toFixed(1)}%`;

  const handleInflowClick = () => {
    setTransactionType("credit");
    setIsModalOpen(true);
  };

  const handleSpendClick = () => {
    setTransactionType("debit");
    setIsModalOpen(true);
  };

  const handleModalClose = () => {
    setIsModalOpen(false);
  };

  const handleBackupModalOpen = () => {
    setIsBackupModalOpen(true);
  };

  const handleBackupModalClose = () => {
    setIsBackupModalOpen(false);
  };

  // Wrapper function to match TransactionModal's expected interface
  const addTransaction = async (
    transaction: Omit<Transaction, "id" | "createdAt" | "updatedAt">,
  ): Promise<void> => {
    await addTransactionHook(transaction);
  };

  // Show loading state while transactions are first fetched. Later
  // refreshes (e.g. after a backup restore) keep the UI mounted.
  if (loading && !hasLoadedOnce) {
    return (
      <div className="min-h-screen bg-[#fbfdfb] banknote-paper p-4 flex items-center justify-center">
        <div className="text-gray-600">Loading...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fbfdfb] banknote-paper p-4">
      <Toaster position="top-center" richColors />
      {debitFlight && (
        <FlyingBanknote
          origin={debitFlight.origin}
          amount={amountsHidden ? CURRENCY_MASK : debitFlight.amount}
          onComplete={() => setDebitFlight(null)}
        />
      )}
      <div className="max-w-4xl mx-auto">
        <Header
          onInflowClick={handleInflowClick}
          onSpendClick={handleSpendClick}
        />

        <main className="space-y-8">
          <section>
            {/*<h2 className="text-base font-medium mb-6">Dashboard</h2>*/}

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 mb-6">
              <DateRangeSelector
                selectedRange={dateRange}
                onRangeChange={setDateRange}
                customRange={customRange}
                onCustomRangeChange={setCustomRange}
              />
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <BackupButton onBackupClick={handleBackupModalOpen} />
                <PrivacyToggleButton
                  hidden={amountsHidden}
                  onToggle={toggleAmountsHidden}
                />
              </div>
            </div>

            <div className="flex gap-6 mb-6 overflow-x-auto hide-scrollbar pb-2">
              <div className="flex-shrink-0">
                <SummaryCard
                  title="Balance"
                  value={balance}
                  description={
                    balance >= 0
                      ? `You have ${currencyText(balance)} available`
                      : `You have a deficit of ${currencyText(Math.abs(balance))}`
                  }
                  variant={balance >= 0 ? "positive" : "negative"}
                  hidden={amountsHidden}
                />
              </div>

              <div className="flex-shrink-0">
                <SummaryCard
                  title="Total Expenses"
                  value={totalExpenses}
                  description={`You've spent ${currencyText(totalExpenses)} so far`}
                  variant="neutral"
                  hidden={amountsHidden}
                />
              </div>

              <div className="flex-shrink-0">
                <SummaryCard
                  title="Total Income"
                  value={totalIncome}
                  description={`You've earned ${currencyText(totalIncome)} total`}
                  variant="positive"
                  hidden={amountsHidden}
                />
              </div>

              <div className="flex-shrink-0">
                <SummaryCard
                  title="Savings Rate"
                  value={savingsRate}
                  description={
                    savingsRate > 0
                      ? `You're saving ${percentText(savingsRate)} of your income`
                      : savingsRate < 0
                        ? `You're overspending by ${percentText(Math.abs(savingsRate))}`
                        : totalIncome === 0
                          ? "Add income to track savings rate"
                          : "Breaking even on spending"
                  }
                  variant={
                    savingsRate > 0
                      ? "positive"
                      : savingsRate < 0
                        ? "negative"
                        : "neutral"
                  }
                  format="percentage"
                  hidden={amountsHidden}
                />
              </div>
            </div>

            <div className="flex flex-col lg:flex-row lg:gap-6">
              <ChartCard
                title="Balance Over Time"
                className="lg:w-1/2 mb-6 lg:mb-0"
              >
                <DashboardChart
                  transactions={filteredTransactions}
                  balance={balance}
                  hidden={amountsHidden}
                />
              </ChartCard>
              <ChartCard title="Expense Breakdown" className="lg:w-1/2">
                <ExpensePieChart
                  transactions={filteredTransactions}
                  hidden={amountsHidden}
                />
              </ChartCard>
            </div>
          </section>
        </main>

        <TransactionModal
          isOpen={isModalOpen}
          onClose={handleModalClose}
          transactionType={transactionType}
          addTransaction={addTransaction}
          onDebitCelebrated={(payload) => {
            setDebitFlight(payload);
            // Mirror the credit timing: the flight plays to its end, then the
            // concern toast lands (scheduled from here so it also fires when
            // reduced-motion skips the visual entirely).
            scheduleDebitToast();
          }}
        />

        <BackupModal
          isOpen={isBackupModalOpen}
          onClose={handleBackupModalClose}
          hidden={amountsHidden}
          onRestored={async () => {
            await refreshTransactions();
          }}
        />

      </div>
    </div>
  );
}

export default App;
