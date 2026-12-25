import { parseIsoDate, parseIsoTimestamp } from "./dates";
import { validateId } from "./ids";
import {
  validateExchangeRate,
  validatePositiveMoney,
  type Direction,
  type ExchangeRate,
  type Money,
  type RoundingMode,
} from "./money";
import type { FinancialAccount } from "./ownership";
import {
  validateLedgerEntry,
  type EffectiveEntry,
  type LedgerEntry,
} from "./ledger";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export interface Transfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  sourceAmount: Money;
  destinationAmount: Money;
  exchangeRate?: ExchangeRate;
  rounding?: RoundingMode;
  effectiveDate: string;
  occurredAt?: string;
  postingDate?: string;
  description: string;
  createdBy: string;
  recordedAt: string;
}

export interface TransferReplacement {
  sourceAmount: Money;
  destinationAmount: Money;
  exchangeRate?: ExchangeRate;
  rounding?: RoundingMode;
  effectiveDate: string;
  occurredAt?: string;
  postingDate?: string;
  description: string;
}

interface TransferCorrectionBase {
  id: string;
  transferId: string;
  supersedes?: string;
  recordedAt: string;
  createdBy: string;
}

export type TransferCorrection =
  | (TransferCorrectionBase & { kind: "replace"; replacement: TransferReplacement })
  | (TransferCorrectionBase & { kind: "reverse"; reason?: string });

export interface FoldedTransfer {
  readonly transfer: Transfer;
  readonly transferId: string;
  readonly reversed: boolean;
  readonly sourceAmount: Money;
  readonly destinationAmount: Money;
  readonly exchangeRate?: ExchangeRate;
  readonly rounding?: RoundingMode;
  readonly effectiveDate: string;
  readonly occurredAt?: string;
  readonly postingDate?: string;
  readonly description: string;
  readonly sourceEntry: LedgerEntry;
  readonly destinationEntry: LedgerEntry;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateRounding(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (value === undefined) return;
  if (value !== "half-up" && value !== "half-even" && value !== "down") {
    issues.push(
      makeIssue(
        "invalid-rounding-mode",
        'Rounding must be "half-up", "half-even", or "down".',
        path,
      ),
    );
  }
}

function validateOptionalDate(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (value === undefined) return;
  const parsed = parseIsoDate(value, path);
  if (!parsed.ok) issues.push(...parsed.issues);
}

function validateOptionalTimestamp(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (value === undefined) return;
  const parsed = parseIsoTimestamp(value, path);
  if (!parsed.ok) issues.push(...parsed.issues);
}

function validateAmountsAgainstAccounts(
  fromAccount: FinancialAccount,
  toAccount: FinancialAccount,
  sourceAmount: Money,
  destinationAmount: Money,
  exchangeRate: unknown,
  rounding: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  const source = validatePositiveMoney(sourceAmount, `${path}.sourceAmount`);
  if (!source.ok) issues.push(...source.issues);
  const destination = validatePositiveMoney(
    destinationAmount,
    `${path}.destinationAmount`,
  );
  if (!destination.ok) issues.push(...destination.issues);
  if (source.ok && source.value.currency !== fromAccount.currency) {
    issues.push(
      makeIssue(
        "currency-mismatch",
        "Source amount currency must match the source account currency.",
        `${path}.sourceAmount.currency`,
      ),
    );
  }
  if (destination.ok && destination.value.currency !== toAccount.currency) {
    issues.push(
      makeIssue(
        "currency-mismatch",
        "Destination amount currency must match the destination account currency.",
        `${path}.destinationAmount.currency`,
      ),
    );
  }

  const sameCurrency = fromAccount.currency === toAccount.currency;
  if (sameCurrency) {
    if (exchangeRate !== undefined) {
      issues.push(
        makeIssue(
          "invalid-transfer-rate",
          "Same-currency transfers must not carry an exchange rate.",
          `${path}.exchangeRate`,
        ),
      );
    }
    if (rounding !== undefined) {
      issues.push(
        makeIssue(
          "invalid-transfer-rate",
          "Same-currency transfers must not carry rounding metadata.",
          `${path}.rounding`,
        ),
      );
    }
    if (
      source.ok &&
      destination.ok &&
      source.value.minorUnits !== destination.value.minorUnits
    ) {
      issues.push(
        makeIssue(
          "transfer-amount-mismatch",
          "Same-currency transfers must have identical source and destination amounts.",
          `${path}.destinationAmount`,
        ),
      );
    }
    return;
  }

  if (exchangeRate === undefined) {
    issues.push(
      makeIssue(
        "missing-exchange-rate",
        "Cross-currency transfers require explicit exchange-rate provenance.",
        `${path}.exchangeRate`,
      ),
    );
  } else {
    const rate = validateExchangeRate(exchangeRate, `${path}.exchangeRate`);
    if (!rate.ok) {
      issues.push(...rate.issues);
    } else {
      if (
        rate.value.baseCurrency !== fromAccount.currency ||
        rate.value.quoteCurrency !== toAccount.currency
      ) {
        issues.push(
          makeIssue(
            "exchange-rate-mismatch",
            "Exchange rate pair must match source and destination account currencies.",
            `${path}.exchangeRate`,
          ),
        );
      }
    }
  }
  validateRounding(rounding, `${path}.rounding`, issues);
}

export function validateTransfer(
  value: unknown,
  accounts: readonly FinancialAccount[],
  path = "transfer",
): DomainResult<Transfer> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-transfer", "Transfer must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const fromId = validateId(value.fromAccountId, `${path}.fromAccountId`);
  if (!fromId.ok) issues.push(...fromId.issues);
  const toId = validateId(value.toAccountId, `${path}.toAccountId`);
  if (!toId.ok) issues.push(...toId.issues);

  const fromAccount =
    fromId.ok ? accounts.find((account) => account.id === fromId.value) : undefined;
  const toAccount =
    toId.ok ? accounts.find((account) => account.id === toId.value) : undefined;
  if (fromId.ok && !fromAccount) {
    issues.push(
      makeIssue(
        "missing-account",
        `Source account "${fromId.value}" does not exist.`,
        `${path}.fromAccountId`,
      ),
    );
  }
  if (toId.ok && !toAccount) {
    issues.push(
      makeIssue(
        "missing-account",
        `Destination account "${toId.value}" does not exist.`,
        `${path}.toAccountId`,
      ),
    );
  }
  if (fromAccount && fromAccount.status !== "active") {
    issues.push(
      makeIssue(
        "inactive-account",
        "Source account must be active.",
        `${path}.fromAccountId`,
      ),
    );
  }
  if (toAccount && toAccount.status !== "active") {
    issues.push(
      makeIssue(
        "inactive-account",
        "Destination account must be active.",
        `${path}.toAccountId`,
      ),
    );
  }
  if (fromAccount && toAccount && fromAccount.id === toAccount.id) {
    issues.push(
      makeIssue(
        "invalid-transfer",
        "Source and destination accounts must differ.",
        `${path}.toAccountId`,
      ),
    );
  }

  if (fromAccount && toAccount) {
    validateAmountsAgainstAccounts(
      fromAccount,
      toAccount,
      value.sourceAmount as Money,
      value.destinationAmount as Money,
      value.exchangeRate,
      value.rounding,
      path,
      issues,
    );
  }
  const effectiveDate = parseIsoDate(value.effectiveDate, `${path}.effectiveDate`);
  if (!effectiveDate.ok) issues.push(...effectiveDate.issues);
  validateOptionalTimestamp(value.occurredAt, `${path}.occurredAt`, issues);
  validateOptionalDate(value.postingDate, `${path}.postingDate`, issues);
  if (typeof value.description !== "string") {
    issues.push(
      makeIssue(
        "invalid-transfer",
        "Transfer description must be a string.",
        `${path}.description`,
      ),
    );
  }
  const createdBy = validateId(value.createdBy, `${path}.createdBy`);
  if (!createdBy.ok) issues.push(...createdBy.issues);
  const recordedAt = parseIsoTimestamp(value.recordedAt, `${path}.recordedAt`);
  if (!recordedAt.ok) issues.push(...recordedAt.issues);

  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  const transfer = value as unknown as Transfer;
  return {
    ok: true,
    value: {
      id: transfer.id,
      fromAccountId: transfer.fromAccountId,
      toAccountId: transfer.toAccountId,
      sourceAmount: { ...transfer.sourceAmount },
      destinationAmount: { ...transfer.destinationAmount },
      ...(transfer.exchangeRate === undefined
        ? {}
        : { exchangeRate: { ...transfer.exchangeRate } }),
      ...(transfer.rounding === undefined
        ? {}
        : { rounding: transfer.rounding }),
      effectiveDate: transfer.effectiveDate,
      ...(transfer.occurredAt === undefined
        ? {}
        : { occurredAt: transfer.occurredAt }),
      ...(transfer.postingDate === undefined
        ? {}
        : { postingDate: transfer.postingDate }),
      description: transfer.description,
      createdBy: transfer.createdBy,
      recordedAt: transfer.recordedAt,
    },
  };
}

export interface CreateTransferInput {
  readonly id: string;
  readonly sourceEntryId: string;
  readonly destinationEntryId: string;
  readonly fromAccountId: string;
  readonly toAccountId: string;
  readonly sourceAmount: Money;
  readonly destinationAmount: Money;
  readonly exchangeRate?: ExchangeRate;
  readonly rounding?: RoundingMode;
  readonly effectiveDate: string;
  readonly occurredAt?: string;
  readonly postingDate?: string;
  readonly description: string;
  readonly createdBy: string;
  readonly recordedAt: string;
}

export interface CreatedTransfer {
  readonly transfer: Transfer;
  readonly entries: readonly [LedgerEntry, LedgerEntry];
}

export function createTransfer(
  input: CreateTransferInput,
  accounts: readonly FinancialAccount[],
): DomainResult<CreatedTransfer> {
  const transferCandidate: Transfer = {
    id: input.id,
    fromAccountId: input.fromAccountId,
    toAccountId: input.toAccountId,
    sourceAmount: input.sourceAmount,
    destinationAmount: input.destinationAmount,
    ...(input.exchangeRate === undefined
      ? {}
      : { exchangeRate: input.exchangeRate }),
    ...(input.rounding === undefined ? {} : { rounding: input.rounding }),
    effectiveDate: input.effectiveDate,
    ...(input.occurredAt === undefined ? {} : { occurredAt: input.occurredAt }),
    ...(input.postingDate === undefined
      ? {}
      : { postingDate: input.postingDate }),
    description: input.description,
    createdBy: input.createdBy,
    recordedAt: input.recordedAt,
  };
  const validatedTransfer = validateTransfer(transferCandidate, accounts);
  if (!validatedTransfer.ok) return validatedTransfer;
  const transfer = validatedTransfer.value;

  const issues: DomainIssue[] = [];
  const sourceId = validateId(input.sourceEntryId, "entries.source.id");
  if (!sourceId.ok) issues.push(...sourceId.issues);
  const destinationId = validateId(
    input.destinationEntryId,
    "entries.destination.id",
  );
  if (!destinationId.ok) issues.push(...destinationId.issues);
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  if (input.sourceEntryId === input.destinationEntryId) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "duplicate-entry-id",
          "Source and destination leg entry IDs must differ.",
          "entries.destination.id",
        ),
      ],
    };
  }

  const common = {
    accountId: "",
    kind: "transfer" as const,
    amount: transfer.sourceAmount,
    effectiveDate: transfer.effectiveDate,
    ...(transfer.occurredAt === undefined
      ? {}
      : { occurredAt: transfer.occurredAt }),
    ...(transfer.postingDate === undefined
      ? {}
      : { postingDate: transfer.postingDate }),
    description: transfer.description,
    recordedAt: transfer.recordedAt,
    createdBy: transfer.createdBy,
    provenance: { kind: "manual" as const },
    transferId: transfer.id,
  };

  const sourceLeg: LedgerEntry = {
    ...common,
    id: input.sourceEntryId,
    accountId: transfer.fromAccountId,
    direction: "outflow" as Direction,
    amount: transfer.sourceAmount,
    transferLeg: "source",
  };
  const destinationLeg: LedgerEntry = {
    ...common,
    id: input.destinationEntryId,
    accountId: transfer.toAccountId,
    direction: "inflow" as Direction,
    amount: transfer.destinationAmount,
    transferLeg: "destination",
  };
  const validatedSource = validateLedgerEntry(sourceLeg, "entries.source");
  if (!validatedSource.ok) issues.push(...validatedSource.issues);
  const validatedDestination = validateLedgerEntry(
    destinationLeg,
    "entries.destination",
  );
  if (!validatedDestination.ok) issues.push(...validatedDestination.issues);
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  if (!validatedSource.ok || !validatedDestination.ok) {
    return { ok: false, issues: sortIssues(issues) };
  }
  return {
    ok: true,
    value: {
      transfer,
      entries: [validatedSource.value, validatedDestination.value],
    },
  };
}

function validateTransferReplacement(
  value: unknown,
  transfer: Transfer,
  fromAccount: FinancialAccount,
  toAccount: FinancialAccount,
  path: string,
): DomainResult<TransferReplacement> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "invalid-replacement",
          "Transfer replacement must be an object.",
          path,
        ),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  validateAmountsAgainstAccounts(
    fromAccount,
    toAccount,
    value.sourceAmount as Money,
    value.destinationAmount as Money,
    value.exchangeRate,
    value.rounding,
    path,
    issues,
  );
  const effectiveDate = parseIsoDate(
    value.effectiveDate,
    `${path}.effectiveDate`,
  );
  if (!effectiveDate.ok) issues.push(...effectiveDate.issues);
  validateOptionalTimestamp(value.occurredAt, `${path}.occurredAt`, issues);
  validateOptionalDate(value.postingDate, `${path}.postingDate`, issues);
  if (typeof value.description !== "string") {
    issues.push(
      makeIssue(
        "invalid-replacement",
        "Transfer replacement description must be a string.",
        `${path}.description`,
      ),
    );
  }
  void transfer;
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  const replacement = value as unknown as TransferReplacement;
  return {
    ok: true,
    value: {
      sourceAmount: { ...replacement.sourceAmount },
      destinationAmount: { ...replacement.destinationAmount },
      ...(replacement.exchangeRate === undefined
        ? {}
        : { exchangeRate: { ...replacement.exchangeRate } }),
      ...(replacement.rounding === undefined
        ? {}
        : { rounding: replacement.rounding }),
      effectiveDate: replacement.effectiveDate,
      ...(replacement.occurredAt === undefined
        ? {}
        : { occurredAt: replacement.occurredAt }),
      ...(replacement.postingDate === undefined
        ? {}
        : { postingDate: replacement.postingDate }),
      description: replacement.description,
    },
  };
}

function validateTransferCorrectionShape(
  value: unknown,
  path: string,
): DomainResult<TransferCorrection> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "invalid-transfer-correction",
          "Transfer correction must be an object.",
          path,
        ),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const transferId = validateId(value.transferId, `${path}.transferId`);
  if (!transferId.ok) issues.push(...transferId.issues);
  if (value.supersedes !== undefined) {
    const supersedes = validateId(value.supersedes, `${path}.supersedes`);
    if (!supersedes.ok) issues.push(...supersedes.issues);
  }
  const recordedAt = parseIsoTimestamp(value.recordedAt, `${path}.recordedAt`);
  if (!recordedAt.ok) issues.push(...recordedAt.issues);
  const createdBy = validateId(value.createdBy, `${path}.createdBy`);
  if (!createdBy.ok) issues.push(...createdBy.issues);
  if (value.kind !== "replace" && value.kind !== "reverse") {
    issues.push(
      makeIssue(
        "invalid-transfer-correction",
        'Transfer correction kind must be "replace" or "reverse".',
        `${path}.kind`,
      ),
    );
  } else if (
    value.kind === "reverse" &&
    value.reason !== undefined &&
    typeof value.reason !== "string"
  ) {
    issues.push(
      makeIssue(
        "invalid-transfer-correction",
        "Reversal reason must be a string when present.",
        `${path}.reason`,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as TransferCorrection };
}

export function foldTransfers(
  transfers: readonly Transfer[],
  corrections: readonly TransferCorrection[],
  entries: readonly LedgerEntry[],
  accounts: readonly FinancialAccount[],
): DomainResult<FoldedTransfer[]> {
  const issues: DomainIssue[] = [];
  const accountList = Array.from(accounts as readonly unknown[]).filter(
    (account): account is FinancialAccount =>
      account !== null && account !== undefined && typeof account === "object",
  );
  const accountsById = new Map(
    accountList.map((account) => [account.id, account]),
  );
  const transfersById = new Map<string, Transfer>();
  const transferList = Array.from(transfers as readonly unknown[]);
  transferList.forEach((transfer, index) => {
    const valid = validateTransfer(transfer, accountList, `transfers[${index}]`);
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (transfersById.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-transfer-id",
          `Duplicate transfer ID "${valid.value.id}".`,
          `transfers[${index}].id`,
        ),
      );
      return;
    }
    transfersById.set(valid.value.id, valid.value);
  });

  const legsByTransferId = new Map<string, LedgerEntry[]>();
  const seenLegIds = new Set<string>();
  const entryList = Array.from(entries as readonly unknown[]);
  entryList.forEach((rawEntry, index) => {
    if (
      rawEntry === null ||
      rawEntry === undefined ||
      typeof rawEntry !== "object"
    ) {
      issues.push(
        makeIssue(
          "invalid-entry",
          "Entry must be an object.",
          `entries[${index}]`,
        ),
      );
      return;
    }
    const entry = rawEntry as LedgerEntry;
    if (entry.kind !== "transfer") return;
    const valid = validateLedgerEntry(entry, `entries[${index}]`);
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (seenLegIds.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-entry-id",
          `Duplicate transfer leg entry ID "${valid.value.id}".`,
          `entries[${index}].id`,
        ),
      );
      return;
    }
    seenLegIds.add(valid.value.id);
    const transferId = valid.value.transferId;
    if (transferId === undefined) return;
    const list = legsByTransferId.get(transferId) ?? [];
    list.push(valid.value);
    legsByTransferId.set(transferId, list);
  });

  for (const [transferId, legs] of legsByTransferId) {
    if (!transfersById.has(transferId)) {
      issues.push(
        makeIssue(
          "orphan-transfer-leg",
          `Transfer legs reference unknown transfer "${transferId}".`,
          "entries",
        ),
      );
    } else if (legs.length > 2) {
      issues.push(
        makeIssue(
          "duplicate-transfer-leg",
          `Transfer "${transferId}" has more than two legs.`,
          "entries",
        ),
      );
    }
  }

  const legByTransfer = new Map<
    string,
    { source: LedgerEntry; destination: LedgerEntry }
  >();
  for (const [transferId, transfer] of transfersById) {
    const legs = legsByTransferId.get(transferId) ?? [];
    if (legs.length !== 2) {
      issues.push(
        makeIssue(
          "missing-transfer-leg",
          `Transfer "${transferId}" must have exactly two linked legs.`,
          "entries",
        ),
      );
      continue;
    }
    const source = legs.find((leg) => leg.transferLeg === "source");
    const destination = legs.find((leg) => leg.transferLeg === "destination");
    if (!source || !destination) {
      issues.push(
        makeIssue(
          "duplicate-transfer-leg",
          `Transfer "${transferId}" must have one source and one destination leg.`,
          "entries",
        ),
      );
      continue;
    }
    if (source.id === destination.id) {
      issues.push(
        makeIssue(
          "invalid-transfer-leg",
          `Transfer "${transferId}" source and destination legs must have distinct entry IDs.`,
          "entries",
        ),
      );
      continue;
    }
    const fromAccount = accountsById.get(transfer.fromAccountId);
    const toAccount = accountsById.get(transfer.toAccountId);
    if (!fromAccount || !toAccount) continue;
    if (source.accountId !== transfer.fromAccountId) {
      issues.push(
        makeIssue(
          "invalid-transfer-leg",
          "Source leg account must match the transfer source account.",
          `entries.${source.id}.accountId`,
        ),
      );
    }
    if (destination.accountId !== transfer.toAccountId) {
      issues.push(
        makeIssue(
          "invalid-transfer-leg",
          "Destination leg account must match the transfer destination account.",
          `entries.${destination.id}.accountId`,
        ),
      );
    }
    if (
      source.amount.currency !== transfer.sourceAmount.currency ||
      source.amount.minorUnits !== transfer.sourceAmount.minorUnits ||
      destination.amount.currency !== transfer.destinationAmount.currency ||
      destination.amount.minorUnits !== transfer.destinationAmount.minorUnits
    ) {
      issues.push(
        makeIssue(
          "transfer-amount-mismatch",
          "Transfer leg amounts must match the transfer group amounts.",
          "entries",
        ),
      );
    }
    legByTransfer.set(transferId, { source, destination });
  }

  const correctionsById = new Map<string, TransferCorrection>();
  const validatedCorrections: TransferCorrection[] = [];
  const correctionList = Array.from(corrections as readonly unknown[]);
  correctionList.forEach((correction, index) => {
    const valid = validateTransferCorrectionShape(
      correction,
      `transferCorrections[${index}]`,
    );
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (correctionsById.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-correction-id",
          `Duplicate correction ID "${valid.value.id}".`,
          `transferCorrections[${index}].id`,
        ),
      );
      return;
    }
    correctionsById.set(valid.value.id, valid.value);
    validatedCorrections.push(valid.value);
  });

  const replacements = new Map<string, TransferReplacement>();
  validatedCorrections.forEach((correction, index) => {
    const path = `transferCorrections[${index}]`;
    const transfer = transfersById.get(correction.transferId);
    if (!transfer) {
      issues.push(
        makeIssue(
          "missing-transfer-correction-target",
          `Transfer correction target "${correction.transferId}" does not exist.`,
          `${path}.transferId`,
        ),
      );
      return;
    }
    if (correction.supersedes !== undefined) {
      const superseded = correctionsById.get(correction.supersedes);
      if (!superseded) {
        issues.push(
          makeIssue(
            "missing-superseded-correction",
            `Superseded correction "${correction.supersedes}" does not exist.`,
            `${path}.supersedes`,
          ),
        );
      } else if (superseded.transferId !== correction.transferId) {
        issues.push(
          makeIssue(
            "correction-target-mismatch",
            "A correction can only supersede a correction for the same transfer.",
            `${path}.supersedes`,
          ),
        );
      }
    }
    if (correction.kind === "replace") {
      const fromAccount = accountsById.get(transfer.fromAccountId);
      const toAccount = accountsById.get(transfer.toAccountId);
      if (fromAccount && toAccount) {
        const replacement = validateTransferReplacement(
          correction.replacement,
          transfer,
          fromAccount,
          toAccount,
          `${path}.replacement`,
        );
        if (!replacement.ok) issues.push(...replacement.issues);
        else replacements.set(correction.id, replacement.value);
      }
    }
  });
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const visited = new Set<string>();
  const inStack = new Set<string>();
  let hasCycle = false;
  const visit = (id: string): void => {
    if (inStack.has(id)) {
      hasCycle = true;
      return;
    }
    if (visited.has(id)) return;
    visited.add(id);
    inStack.add(id);
    const correction = correctionsById.get(id);
    if (correction?.supersedes !== undefined) visit(correction.supersedes);
    inStack.delete(id);
  };
  for (const correction of validatedCorrections) visit(correction.id);
  if (hasCycle) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "correction-cycle",
          "Transfer correction supersedes chains must be acyclic.",
          "transferCorrections",
        ),
      ],
    };
  }

  const supersededIds = new Set<string>();
  for (const correction of validatedCorrections) {
    if (correction.supersedes !== undefined) supersededIds.add(correction.supersedes);
  }
  const headsByTransfer = new Map<string, TransferCorrection[]>();
  for (const correction of validatedCorrections) {
    if (supersededIds.has(correction.id)) continue;
    const list = headsByTransfer.get(correction.transferId) ?? [];
    list.push(correction);
    headsByTransfer.set(correction.transferId, list);
  }

  const folded: FoldedTransfer[] = [];
  for (const [transferId, transfer] of transfersById) {
    const legs = legByTransfer.get(transferId);
    if (!legs) continue;
    const heads = headsByTransfer.get(transferId) ?? [];
    if (heads.length > 1) {
      issues.push(
        makeIssue(
          "conflicting-corrections",
          `Transfer "${transferId}" has multiple active correction heads.`,
          `transfers.${transferId}`,
        ),
      );
      continue;
    }
    const fromAccount = accountsById.get(transfer.fromAccountId);
    const toAccount = accountsById.get(transfer.toAccountId);
    if (!fromAccount || !toAccount) continue;
    const head = heads[0];
    if (!head) {
      folded.push({
        transfer,
        transferId,
        reversed: false,
        sourceAmount: { ...transfer.sourceAmount },
        destinationAmount: { ...transfer.destinationAmount },
        ...(transfer.exchangeRate === undefined
          ? {}
          : { exchangeRate: { ...transfer.exchangeRate } }),
        ...(transfer.rounding === undefined ? {} : { rounding: transfer.rounding }),
        effectiveDate: transfer.effectiveDate,
        ...(transfer.occurredAt === undefined
          ? {}
          : { occurredAt: transfer.occurredAt }),
        ...(transfer.postingDate === undefined
          ? {}
          : { postingDate: transfer.postingDate }),
        description: transfer.description,
        sourceEntry: legs.source,
        destinationEntry: legs.destination,
      });
      continue;
    }
    if (head.kind === "reverse") {
      folded.push({
        transfer,
        transferId,
        reversed: true,
        sourceAmount: { currency: fromAccount.currency, minorUnits: "0" },
        destinationAmount: { currency: toAccount.currency, minorUnits: "0" },
        ...(transfer.exchangeRate === undefined
          ? {}
          : { exchangeRate: { ...transfer.exchangeRate } }),
        ...(transfer.rounding === undefined ? {} : { rounding: transfer.rounding }),
        effectiveDate: transfer.effectiveDate,
        ...(transfer.occurredAt === undefined
          ? {}
          : { occurredAt: transfer.occurredAt }),
        ...(transfer.postingDate === undefined
          ? {}
          : { postingDate: transfer.postingDate }),
        description: transfer.description,
        sourceEntry: legs.source,
        destinationEntry: legs.destination,
      });
      continue;
    }
    const replacement = replacements.get(head.id);
    if (!replacement) {
      issues.push(
        makeIssue(
          "invalid-transfer-correction",
          "Transfer replacement payload could not be resolved.",
          `transferCorrections.${head.id}`,
        ),
      );
      continue;
    }
    folded.push({
      transfer,
      transferId,
      reversed: false,
      sourceAmount: { ...replacement.sourceAmount },
      destinationAmount: { ...replacement.destinationAmount },
      ...(replacement.exchangeRate === undefined
        ? {}
        : { exchangeRate: { ...replacement.exchangeRate } }),
      ...(replacement.rounding === undefined
        ? {}
        : { rounding: replacement.rounding }),
      effectiveDate: replacement.effectiveDate,
      ...(replacement.occurredAt === undefined
        ? {}
        : { occurredAt: replacement.occurredAt }),
      ...(replacement.postingDate === undefined
        ? {}
        : { postingDate: replacement.postingDate }),
      description: replacement.description,
      sourceEntry: legs.source,
      destinationEntry: legs.destination,
    });
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  folded.sort((a, b) =>
    a.transferId < b.transferId ? -1 : a.transferId > b.transferId ? 1 : 0,
  );
  return { ok: true, value: folded };
}

export function buildTransferLegEffectiveEntries(
  folded: readonly FoldedTransfer[],
): EffectiveEntry[] {
  const result: EffectiveEntry[] = [];
  const foldedList = Array.from(folded as readonly unknown[]);
  for (const raw of foldedList) {
    if (raw === null || raw === undefined || typeof raw !== "object") continue;
    const item = raw as FoldedTransfer;
    if (!item.sourceEntry || !item.destinationEntry) continue;
    const baseSource = item.sourceEntry;
    result.push({
      id: baseSource.id,
      accountId: baseSource.accountId,
      kind: "transfer",
      direction: "outflow",
      amount: { ...item.sourceAmount },
      reversed: item.reversed,
      effectiveDate: item.effectiveDate,
      ...(item.occurredAt === undefined ? {} : { occurredAt: item.occurredAt }),
      ...(item.postingDate === undefined
        ? {}
        : { postingDate: item.postingDate }),
      ...(baseSource.timezone === undefined
        ? {}
        : { timezone: baseSource.timezone }),
      description: item.description,
      allocations: [],
      transferId: item.transferId,
      transferLeg: "source",
      sourceEntry: baseSource,
    });
    const baseDestination = item.destinationEntry;
    result.push({
      id: baseDestination.id,
      accountId: baseDestination.accountId,
      kind: "transfer",
      direction: "inflow",
      amount: { ...item.destinationAmount },
      reversed: item.reversed,
      effectiveDate: item.effectiveDate,
      ...(item.occurredAt === undefined ? {} : { occurredAt: item.occurredAt }),
      ...(item.postingDate === undefined
        ? {}
        : { postingDate: item.postingDate }),
      ...(baseDestination.timezone === undefined
        ? {}
        : { timezone: baseDestination.timezone }),
      description: item.description,
      allocations: [],
      transferId: item.transferId,
      transferLeg: "destination",
      sourceEntry: baseDestination,
    });
  }
  return result;
}
