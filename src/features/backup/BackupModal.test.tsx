import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BackupModal } from "./BackupModal";
import { createLegacyBackup } from "../../services/backup/legacyBackupFormat";
import {
  legacyCategories,
  legacyTransactions,
} from "../../test/fixtures/legacyBackupFixtures";
import type { BackupSummary, LegacyBackupV1 } from "../../services/backup/legacyBackupFormat";

vi.mock("../../services/backup/LegacyBackupService", () => ({
  getBackupOverview: vi.fn(),
  exportBackup: vi.fn(),
  restoreBackup: vi.fn(),
}));

import {
  exportBackup,
  getBackupOverview,
  restoreBackup,
} from "../../services/backup/LegacyBackupService";

const getBackupOverviewMock = vi.mocked(getBackupOverview);
const exportBackupMock = vi.mocked(exportBackup);
const restoreBackupMock = vi.mocked(restoreBackup);

const summary: BackupSummary = {
  transactionCount: 3,
  categoryCount: 2,
  currencies: [
    {
      currency: "NGN",
      transactionCount: 2,
      creditCount: 1,
      debitCount: 1,
      creditTotal: 250000.75,
      debitTotal: 12345.5,
    },
  ],
};

const backup: LegacyBackupV1 = createLegacyBackup(
  legacyTransactions,
  legacyCategories,
  new Date("2025-03-02T09:15:30.123Z"),
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderModal(overrides: {
  onClose?: () => void;
  onRestored?: () => Promise<void> | void;
} = {}) {
  const onClose = overrides.onClose ?? vi.fn();
  const onRestored = overrides.onRestored ?? vi.fn();
  render(
    <BackupModal isOpen onClose={onClose} onRestored={onRestored} />,
  );
  return { onClose, onRestored };
}

async function uploadBackup(
  user: ReturnType<typeof userEvent.setup>,
  content: string,
  name = "backup.json",
) {
  const input = screen.getByLabelText(/choose backup file/i) as HTMLInputElement;
  const file = new File([content], name, { type: "application/json" });
  await user.upload(input, file);
}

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

describe("BackupModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getBackupOverviewMock.mockResolvedValue(summary);
    exportBackupMock.mockResolvedValue({
      filename: "fintrac-legacy-backup-20250302T091530123Z.json",
      exportedAt: "2025-03-02T09:15:30.123Z",
      summary,
    });
    restoreBackupMock.mockResolvedValue({
      transactions: legacyTransactions.length,
      categories: legacyCategories.length,
    });
  });

  it("shows the unencrypted warning and current database summary", async () => {
    renderModal();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/not encrypted/i)).toBeInTheDocument();
    expect(
      screen.getByText(/anyone\s+who gets the file can read it/i),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Transactions:/).closest("p")).toHaveTextContent(
        "Transactions: 3",
      );
    });
    expect(screen.getByText(/Categories:/).closest("p")).toHaveTextContent(
      "Categories: 2",
    );
    expect(getBackupOverviewMock).toHaveBeenCalledTimes(1);
  });

  it("shows an overview error and allows retry", async () => {
    const user = userEvent.setup();
    getBackupOverviewMock.mockRejectedValueOnce(new Error("db is unavailable"));
    renderModal();

    await waitFor(() => {
      expect(screen.getByText("db is unavailable")).toBeInTheDocument();
    });

    getBackupOverviewMock.mockResolvedValueOnce(summary);
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByText(/Transactions:/)).toBeInTheDocument();
    });
    expect(getBackupOverviewMock).toHaveBeenCalledTimes(2);
  });

  it("disables export while pending, blocks double submit, and reports the download started accurately", async () => {
    const user = userEvent.setup();
    const pending = deferred<{
      filename: string;
      exportedAt: string;
      summary: BackupSummary;
    }>();
    exportBackupMock.mockReturnValueOnce(pending.promise);
    renderModal();

    const exportButton = screen.getByRole("button", {
      name: /download backup/i,
    });
    await user.click(exportButton);
    expect(exportButton).toBeDisabled();
    await user.click(exportButton);
    expect(exportBackupMock).toHaveBeenCalledTimes(1);

    pending.resolve({
      filename: "fintrac-legacy-backup-20250302T091530123Z.json",
      exportedAt: "2025-03-02T09:15:30.123Z",
      summary,
    });

    await waitFor(() => {
      expect(screen.getByText(/Download started:/)).toBeInTheDocument();
    });
    expect(
      screen.getByText("fintrac-legacy-backup-20250302T091530123Z.json"),
    ).toBeInTheDocument();
    expect(screen.getByText(/Check your browser's Downloads/i)).toBeInTheDocument();
    expect(screen.queryByText(/backed up successfully/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/saved successfully/i)).not.toBeInTheDocument();
  });

  it("shows a download error and no success state when export throws", async () => {
    const user = userEvent.setup();
    exportBackupMock.mockRejectedValueOnce(new Error("download blocked"));
    renderModal();

    await user.click(
      screen.getByRole("button", { name: /download backup/i }),
    );

    await waitFor(() => {
      expect(screen.getByText("download blocked")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Download started:/)).not.toBeInTheDocument();
  });

  it("rejects malformed and invalid files with bounded errors and no preview", async () => {
    const user = userEvent.setup();
    renderModal();

    const input = screen.getByLabelText(/choose backup file/i);
    expect(input).toHaveAttribute("accept", ".json,application/json");

    await uploadBackup(user, "{not json", "bad.json");

    await waitFor(() => {
      expect(screen.getByText(/not valid JSON/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /restore into empty database/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: /I understand/i }),
    ).not.toBeInTheDocument();

    // Invalid envelope is rejected too, and a new selection clears the old error.
    await uploadBackup(
      user,
      JSON.stringify({ ...backup, version: 2 }),
      "wrong-version.json",
    );
    await waitFor(() => {
      expect(screen.getByText(/Unsupported backup version/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/not valid JSON/i)).not.toBeInTheDocument();
  });

  it("shows a valid preview and requires acknowledgement before restoring", async () => {
    const user = userEvent.setup();
    renderModal();

    await uploadBackup(user, JSON.stringify(backup));

    await waitFor(() => {
      expect(screen.getByText(/Exported:/)).toBeInTheDocument();
    });
    expect(screen.getByText("backup.json")).toBeInTheDocument();
    expect(screen.getByText(/FinTracDB/)).toBeInTheDocument();
    expect(screen.getAllByText(/NGN/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Credit:/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Debit:/).length).toBeGreaterThan(0);
    expect(screen.getByText(/empty database only/i)).toBeInTheDocument();

    const confirmButton = screen.getByRole("button", {
      name: /restore into empty database/i,
    });
    expect(confirmButton).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /I understand/i }));
    expect(confirmButton).toBeEnabled();
  });

  it("restores once, blocks double submit, invokes refresh, and shows restored counts", async () => {
    const user = userEvent.setup();
    const pending = deferred<{ transactions: number; categories: number }>();
    restoreBackupMock.mockReturnValueOnce(pending.promise);
    const onRestored = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(
      <BackupModal isOpen onClose={onClose} onRestored={onRestored} />,
    );

    await uploadBackup(user, JSON.stringify(backup));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /restore into empty database/i }),
      ).toBeInTheDocument();
    });
    await user.click(screen.getByRole("checkbox", { name: /I understand/i }));

    const confirmButton = screen.getByRole("button", {
      name: /restore into empty database/i,
    });
    await user.click(confirmButton);
    await user.click(confirmButton);
    expect(restoreBackupMock).toHaveBeenCalledTimes(1);
    expect(confirmButton).toBeDisabled();

    pending.resolve({
      transactions: legacyTransactions.length,
      categories: legacyCategories.length,
    });

    await waitFor(() => {
      expect(screen.getByText(/Restored/i, { selector: "p" })).toBeInTheDocument();
    });
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(/3 transaction\(s\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2 category\(ies\)/).length).toBeGreaterThan(0);
    // Overview counts are re-read after a successful restore.
    await waitFor(() => {
      expect(getBackupOverviewMock).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /restore into empty database/i }),
    ).not.toBeInTheDocument();
  });

  it("does not present a refresh callback failure as a restore failure", async () => {
    const user = userEvent.setup();
    const onRestored = vi.fn().mockRejectedValue(new Error("refresh failed"));
    render(
      <BackupModal isOpen onClose={vi.fn()} onRestored={onRestored} />,
    );

    await uploadBackup(user, JSON.stringify(backup));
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
      expect(screen.getByText(/Restored/i, { selector: "p" })).toBeInTheDocument();
    });
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows non-empty database guidance, keeps the preview, and no success state", async () => {
    const user = userEvent.setup();
    restoreBackupMock.mockRejectedValueOnce(
      new Error(
        "Restore requires an empty database, but found 3 transaction(s) and 2 category(ies). Use a fresh browser profile, or export and clear this data manually. This tool will not clear or merge existing data.",
      ),
    );
    renderModal();

    await uploadBackup(user, JSON.stringify(backup));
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
      expect(screen.getByRole("alert")).toHaveTextContent(/fresh browser profile/i);
    });
    expect(screen.getByText(/Exported:/)).toBeInTheDocument();
    expect(screen.queryByText(/Restored/i)).not.toBeInTheDocument();
  });

  it("clears stale preview, errors, and acknowledgement when selecting a new file", async () => {
    const user = userEvent.setup();
    renderModal();

    await uploadBackup(user, JSON.stringify(backup), "first.json");
    await waitFor(() => {
      expect(screen.getByText(/Exported:/)).toBeInTheDocument();
    });
    await user.click(screen.getByRole("checkbox", { name: /I understand/i }));
    expect(screen.getByRole("checkbox")).toBeChecked();

    await uploadBackup(user, "{bad", "broken.json");
    await waitFor(() => {
      expect(screen.getByText(/not valid JSON/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Exported:/)).not.toBeInTheDocument();

    await uploadBackup(user, JSON.stringify(backup), "second.json");
    await waitFor(() => {
      expect(screen.getByText(/Exported:/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/not valid JSON/i)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("blocks close attempts while restoring", async () => {
    const user = userEvent.setup();
    const pending = deferred<{ transactions: number; categories: number }>();
    restoreBackupMock.mockReturnValueOnce(pending.promise);
    const { onClose } = renderModal();

    await uploadBackup(user, JSON.stringify(backup));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /restore into empty database/i }),
      ).toBeInTheDocument();
    });
    await user.click(screen.getByRole("checkbox", { name: /I understand/i }));
    await user.click(
      screen.getByRole("button", { name: /restore into empty database/i }),
    );

    const closeButton = screen.getByRole("button", { name: "Close dialog" });
    expect(closeButton).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    pending.resolve({ transactions: 3, categories: 2 });
    await waitFor(() => {
      expect(screen.getByText(/Restored/i, { selector: "p" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
