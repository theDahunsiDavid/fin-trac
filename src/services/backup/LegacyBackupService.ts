import {
  createBackupFilename,
  createLegacyBackup,
  getBackupSummary,
  validateLegacyBackup,
  type BackupSummary,
  type LegacyBackupV1,
} from "./legacyBackupFormat";
import { downloadJson } from "./browserDownload";
import {
  legacyBackupRepository,
  type RestoreCounts,
} from "../repos/LegacyBackupRepository";

export interface BackupExportResult {
  filename: string;
  exportedAt: string;
  summary: BackupSummary;
}

export async function getBackupOverview(): Promise<BackupSummary> {
  const snapshot = await legacyBackupRepository.readSnapshot();
  return getBackupSummary(snapshot.transactions, snapshot.categories);
}

export async function exportBackup(): Promise<BackupExportResult> {
  const snapshot = await legacyBackupRepository.readSnapshot();
  const now = new Date();
  const backup = createLegacyBackup(
    snapshot.transactions,
    snapshot.categories,
    now,
  );

  const validation = validateLegacyBackup(backup);
  if (!validation.ok) {
    throw new Error(
      `Cannot create backup: ${validation.errors.join(" ")}`,
    );
  }

  const json = JSON.stringify(backup, null, 2);
  const filename = createBackupFilename(backup.exportedAt);
  downloadJson(filename, json);

  return {
    filename,
    exportedAt: backup.exportedAt,
    summary: getBackupSummary(backup.transactions, backup.categories),
  };
}

export async function restoreBackup(
  backup: LegacyBackupV1,
): Promise<RestoreCounts> {
  return await legacyBackupRepository.restoreEmpty(backup);
}
