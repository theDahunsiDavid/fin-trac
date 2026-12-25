import {
  parseLegacyBackup,
  validateLegacyBackup,
  type LegacyBackupV1,
} from "../../services/backup/legacyBackupFormat";
import { makeIssue, sortIssues, type DomainResult } from "../result";

export type { LegacyBackupV1 };

export type LegacyRawRecord = Readonly<Record<string, unknown>>;

export interface LegacyBackupData {
  readonly exportedAt: string;
  readonly transactions: readonly LegacyRawRecord[];
  readonly categories: readonly LegacyRawRecord[];
}

function toBackupData(backup: LegacyBackupV1): LegacyBackupData {
  return {
    exportedAt: backup.exportedAt,
    transactions: backup.transactions as unknown as readonly LegacyRawRecord[],
    categories: backup.categories as unknown as readonly LegacyRawRecord[],
  };
}

function errorsToResult(errors: readonly string[]): DomainResult<LegacyBackupData> {
  return {
    ok: false,
    issues: sortIssues(
      errors.map((message) =>
        makeIssue("legacy-backup-invalid", message, "backup"),
      ),
    ),
  };
}

export function validateLegacyBackupData(
  input: unknown,
): DomainResult<LegacyBackupData> {
  const result = validateLegacyBackup(input);
  if (!result.ok) return errorsToResult(result.errors);
  return { ok: true, value: toBackupData(result.backup) };
}

export function parseLegacyBackupText(
  text: string,
): DomainResult<LegacyBackupData> {
  const result = parseLegacyBackup(text);
  if (!result.ok) return errorsToResult(result.errors);
  return { ok: true, value: toBackupData(result.backup) };
}
