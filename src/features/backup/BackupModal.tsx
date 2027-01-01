import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Modal } from "../../components/Modal";
import {
  getBackupSummary,
  parseLegacyBackup,
  type BackupSummary,
  type LegacyBackupV1,
} from "../../services/backup/legacyBackupFormat";
import {
  exportBackup,
  getBackupOverview,
  restoreBackup,
} from "../../services/backup/LegacyBackupService";
import { MASK } from "../../services/utils/amountMask";

interface BackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called after a successful restore commits, to refresh app data. */
  onRestored?: () => Promise<void> | void;
  /** Hide monetary totals while the global privacy mask is active. */
  hidden?: boolean;
}

interface RestorePreview {
  backup: LegacyBackupV1;
  summary: BackupSummary;
  sourceLabel: string;
}

interface RestoredCounts {
  transactions: number;
  categories: number;
}

function formatAmount(currency: string, amount: number): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
    }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function SummaryDetails({
  summary,
  hidden = false,
}: {
  summary: BackupSummary;
  hidden?: boolean;
}) {
  return (
    <div className="space-y-1 text-sm text-gray-700">
      <p>
        <span className="font-medium">Transactions:</span>{" "}
        {summary.transactionCount}
      </p>
      <p>
        <span className="font-medium">Categories:</span>{" "}
        {summary.categoryCount}
      </p>
      {summary.currencies.length > 0 && (
        <ul className="space-y-1 pt-1">
          {summary.currencies.map((group) => (
            <li
              key={group.currency}
              className="rounded bg-gray-50 px-2 py-1.5 break-words"
            >
              <span className="font-medium font-mono">{group.currency}</span>
              <span className="block font-mono text-gray-700">
                Credit:{" "}
                {hidden ? MASK : formatAmount(group.currency, group.creditTotal)}{" "}
                ({group.creditCount})
              </span>
              <span className="block font-mono text-gray-700">
                Debit:{" "}
                {hidden ? MASK : formatAmount(group.currency, group.debitTotal)}{" "}
                ({group.debitCount})
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BackupModal({
  isOpen,
  onClose,
  onRestored,
  hidden = false,
}: BackupModalProps) {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [overview, setOverview] = useState<BackupSummary | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<{
    filename: string;
    exportedAt: string;
    summary: BackupSummary;
  } | null>(null);

  const [parsing, setParsing] = useState(false);
  const [parseErrors, setParseErrors] = useState<string[] | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoredCounts, setRestoredCounts] = useState<RestoredCounts | null>(
    null,
  );

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const summary = await getBackupOverview();
      setOverview(summary);
    } catch (error) {
      setOverview(null);
      setOverviewError(
        errorMessage(error, "Could not read the current database summary."),
      );
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setExportError(null);
    setExportResult(null);
    setParseErrors(null);
    setPreview(null);
    setAcknowledged(false);
    setRestoreError(null);
    setRestoredCounts(null);
    setOverviewLoading(true);
    setOverviewError(null);

    getBackupOverview()
      .then((summary) => {
        if (!cancelled) setOverview(summary);
      })
      .catch((error) => {
        if (cancelled) return;
        setOverview(null);
        setOverviewError(
          errorMessage(error, "Could not read the current database summary."),
        );
      })
      .finally(() => {
        if (!cancelled) setOverviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const busy = exporting || parsing || restoring;

  const handleClose = () => {
    if (restoring) return;
    onClose();
  };

  const handleExport = async () => {
    if (exporting || restoring) return;
    setExporting(true);
    setExportError(null);
    try {
      const result = await exportBackup();
      setExportResult(result);
      setOverview(result.summary);
    } catch (error) {
      setExportResult(null);
      setExportError(
        errorMessage(error, "Could not start the download."),
      );
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset so selecting the same file again still fires a change event.
    event.target.value = "";
    if (!file) return;

    setParseErrors(null);
    setPreview(null);
    setAcknowledged(false);
    setRestoreError(null);
    setRestoredCounts(null);
    setParsing(true);

    try {
      const text = await file.text();
      const result = parseLegacyBackup(text);
      if (!result.ok) {
        setParseErrors(result.errors);
        return;
      }
      setPreview({
        backup: result.backup,
        summary: getBackupSummary(
          result.backup.transactions,
          result.backup.categories,
        ),
        sourceLabel: file.name,
      });
    } catch {
      setParseErrors(["The selected file could not be read."]);
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!preview || !acknowledged || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      const counts = await restoreBackup(preview.backup);
      setRestoredCounts(counts);
      setPreview(null);
      setAcknowledged(false);
      setParseErrors(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      try {
        setOverview(await getBackupOverview());
      } catch {
        // Non-fatal: the restore already committed.
      }
      if (onRestored) {
        try {
          await onRestored();
        } catch {
          // The restore already committed; a refresh failure is not a restore failure.
        }
      }
    } catch (error) {
      setRestoreError(
        errorMessage(error, "Restore failed. No data was changed."),
      );
    } finally {
      setRestoring(false);
    }
  };

  const statusMessage = restoring
    ? "Restoring backup…"
    : exportResult
      ? "Download started."
      : restoredCounts
        ? `Restored ${restoredCounts.transactions} transaction(s) and ${restoredCounts.categories} category(ies).`
        : exporting
          ? "Preparing backup download…"
          : parsing
            ? "Reading backup file…"
            : "";

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Backup & Restore"
      panelClassName="max-w-lg"
      closeDisabled={restoring}
    >
      <div className="space-y-6">
        <div
          role="note"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p className="font-semibold">This backup file is not encrypted.</p>
          <p className="mt-1">
            It contains your financial transaction data in plain text. Anyone
            who gets the file can read it. Store it somewhere private.
          </p>
        </div>

        <section aria-labelledby="backup-export-heading" className="space-y-3">
          <h4
            id="backup-export-heading"
            className="text-base font-semibold text-gray-900"
          >
            Export backup
          </h4>

          {overviewLoading && (
            <p className="text-sm text-gray-600">Loading current counts…</p>
          )}

          {overviewError && !overviewLoading && (
            <div role="alert" className="space-y-2 text-sm text-red-700">
              <p className="break-words">{overviewError}</p>
              <button
                type="button"
                onClick={loadOverview}
                className="rounded border border-gray-300 px-3 py-1.5 text-gray-700 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                Retry
              </button>
            </div>
          )}

          {overview && !overviewLoading && !overviewError && (
            <div className="rounded-md border border-gray-200 p-3">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500">
                Current database
              </p>
              <SummaryDetails summary={overview} hidden={hidden} />
            </div>
          )}

          <button
            type="button"
            onClick={handleExport}
            disabled={busy}
            className="w-full rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 transition-colors disabled:bg-emerald-100 disabled:text-emerald-800 disabled:cursor-not-allowed sm:w-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
          >
            {exporting ? "Preparing download…" : "Download backup (.json)"}
          </button>

          {exportError && (
            <p role="alert" className="break-words text-sm text-red-700">
              {exportError}
            </p>
          )}

          {exportResult && (
            <div className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <p className="break-words">
                Download started:{" "}
                <span className="font-mono break-all">
                  {exportResult.filename}
                </span>
                . Check your browser&apos;s Downloads.
              </p>
              <p>
                Exported at{" "}
                <span className="font-mono">{exportResult.exportedAt}</span>
              </p>
              <SummaryDetails summary={exportResult.summary} hidden={hidden} />
              <p className="text-xs text-emerald-800">
                Reminder: this file is not encrypted.
              </p>
            </div>
          )}
        </section>

        <hr className="border-gray-200" />

        <section aria-labelledby="backup-restore-heading" className="space-y-3">
          <h4
            id="backup-restore-heading"
            className="text-base font-semibold text-gray-900"
          >
            Restore backup
          </h4>

          <p className="text-sm text-gray-700">
            Restore only works when the database is completely empty. It will
            not clear or merge existing data. If either table already has
            records, use a fresh browser profile or export and clear this
            browser&apos;s data manually first.
          </p>

          <div className="space-y-1">
            <label
              htmlFor={fileInputId}
              className="block text-sm font-medium text-gray-900"
            >
              Choose backup file (.json)
            </label>
            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              disabled={restoring}
              aria-describedby={`${fileInputId}-hint`}
              className="block w-full text-sm text-gray-700 file:mr-3 file:rounded-md file:border-0 file:bg-gray-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-gray-800 hover:file:bg-gray-200 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            />
            <p id={`${fileInputId}-hint`} className="text-xs text-gray-500">
              The file is parsed and validated before anything is written.
            </p>
          </div>

          {parsing && (
            <p className="text-sm text-gray-600">Reading backup file…</p>
          )}

          {parseErrors && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
            >
              <p className="font-medium">This file cannot be restored:</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 break-words">
                {parseErrors.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            </div>
          )}

          {preview && (
            <div className="space-y-3 rounded-md border border-gray-200 p-3">
              <div className="space-y-1 text-sm text-gray-700">
                <p className="break-all">
                  <span className="font-medium">File:</span>{" "}
                  <span className="font-mono">{preview.sourceLabel}</span>
                </p>
                <p className="break-all">
                  <span className="font-medium">Exported:</span>{" "}
                  <span className="font-mono">{preview.backup.exportedAt}</span>
                </p>
                <p>
                  <span className="font-medium">Database:</span>{" "}
                  <span className="font-mono">
                    {preview.backup.database.name} (v
                    {preview.backup.database.version})
                  </span>
                </p>
              </div>

              <SummaryDetails summary={preview.summary} hidden={hidden} />

              <div className="flex items-start gap-2">
                <input
                  id={`${fileInputId}-ack`}
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                  disabled={restoring}
                  className="mt-1 h-4 w-4 rounded border-gray-300 accent-emerald-600 focus:ring-emerald-600"
                />
                <label
                  htmlFor={`${fileInputId}-ack`}
                  className="text-sm text-gray-700"
                >
                  I understand this restores into an empty database only and
                  will not clear or merge existing records.
                </label>
              </div>

              <button
                type="button"
                onClick={handleConfirmRestore}
                disabled={!acknowledged || busy}
                className="w-full rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 transition-colors disabled:bg-emerald-100 disabled:text-emerald-800 disabled:cursor-not-allowed sm:w-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
              >
                {restoring ? "Restoring…" : "Restore into empty database"}
              </button>
            </div>
          )}

          {restoreError && (
            <div
              role="alert"
              className="break-words rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
            >
              {restoreError}
            </div>
          )}

          {restoredCounts && (
            <div className="space-y-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <p>
                Restored{" "}
                <span className="font-medium">
                  {restoredCounts.transactions} transaction(s)
                </span>{" "}
                and{" "}
                <span className="font-medium">
                  {restoredCounts.categories} category(ies)
                </span>
                .
              </p>
              <button
                type="button"
                onClick={handleClose}
                className="w-full rounded-md border border-emerald-600 px-4 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 sm:w-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                Done
              </button>
            </div>
          )}
        </section>

        <div role="status" aria-live="polite" className="sr-only">
          {statusMessage}
        </div>
      </div>
    </Modal>
  );
}
