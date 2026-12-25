import {
  parseLegacyBackup,
  validateLegacyBackup,
  type LegacyBackupV1,
} from "../../services/backup/legacyBackupFormat";
import {
  makeIssue,
  sortIssues,
  type DomainIssue,
  type DomainResult,
} from "../result";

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

function errorsToIssues(errors: readonly string[]) {
  return sortIssues(
    errors.map((message) =>
      makeIssue("legacy-backup-invalid", message, "backup"),
    ),
  );
}

function errorsToResult(errors: readonly string[]): DomainResult<LegacyBackupData> {
  return { ok: false, issues: errorsToIssues(errors) };
}

export interface LegacyBackupTextForPlanning {
  readonly backup?: LegacyBackupData;
  readonly raw?: unknown;
  readonly issues: readonly DomainIssue[];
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

export function parseLegacyBackupTextForPlanning(
  text: string,
): LegacyBackupTextForPlanning {
  const result = parseLegacyBackup(text);
  if (result.ok) return { backup: toBackupData(result.backup), issues: [] };
  const issues = errorsToIssues(result.errors);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { issues };
  }
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    return { raw, issues };
  }
  return { issues };
}
