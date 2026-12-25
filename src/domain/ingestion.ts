import { resolveAccountAccess, type AccessContext } from "./access";
import { parseIsoDate, parseIsoTimestamp } from "./dates";
import { validateId } from "./ids";
import {
  validatePositiveMoney,
  type Direction,
  type Money,
} from "./money";
import type { CategoryId, FinancialAccountId, LedgerEntryId, ObservationId, SourceDocumentId, UserId } from "./ids";
import {
  validateLedgerEntry,
  type LedgerEntry,
} from "./ledger";
import { makeIssue, sortIssues, type DomainIssue, type DomainResult } from "./result";

export type SourceDocumentKind =
  | "manual"
  | "statement-csv"
  | "legacy-backup-v1"
  | "email";

export interface SourceDocument {
  id: SourceDocumentId;
  ownerUserId: UserId;
  kind: SourceDocumentKind;
  fileFingerprint?: string;
  accountId?: FinancialAccountId;
  originalExportedAt?: string;
  receivedAt: string;
  createdAt: string;
}

export type ProposedKind =
  | "income"
  | "expense"
  | "transfer-candidate"
  | "refund-candidate"
  | "unknown";

export interface IngestObservation {
  id: ObservationId;
  sourceDocumentId: SourceDocumentId;
  ownerUserId: UserId;
  sourceRecordId: string;
  provider: string;
  externalTransactionId?: string;
  parserVersion: string;
  accountId?: FinancialAccountId;
  proposedKind: ProposedKind;
  direction: Direction;
  amount: Money;
  effectiveDate: string;
  occurredAt?: string;
  postingDate?: string;
  description: string;
  categoryId?: CategoryId;
  rawRecord: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateSourceDocument(
  value: unknown,
  path = "sourceDocument",
): DomainResult<SourceDocument> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-source-document", "Source document must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const owner = validateId(value.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  if (
    value.kind !== "manual" &&
    value.kind !== "statement-csv" &&
    value.kind !== "legacy-backup-v1" &&
    value.kind !== "email"
  ) {
    issues.push(
      makeIssue(
        "invalid-source-document",
        "Source document kind is not supported.",
        `${path}.kind`,
      ),
    );
  }
  if (value.fileFingerprint !== undefined && !isNonEmptyString(value.fileFingerprint)) {
    issues.push(
      makeIssue(
        "invalid-source-document",
        "fileFingerprint must be non-empty when present.",
        `${path}.fileFingerprint`,
      ),
    );
  }
  if (value.accountId !== undefined) {
    const account = validateId(value.accountId, `${path}.accountId`);
    if (!account.ok) issues.push(...account.issues);
  }
  if (value.originalExportedAt !== undefined) {
    const parsed = parseIsoTimestamp(value.originalExportedAt, `${path}.originalExportedAt`);
    if (!parsed.ok) issues.push(...parsed.issues);
  }
  const receivedAt = parseIsoTimestamp(value.receivedAt, `${path}.receivedAt`);
  if (!receivedAt.ok) issues.push(...receivedAt.issues);
  const createdAt = parseIsoTimestamp(value.createdAt, `${path}.createdAt`);
  if (!createdAt.ok) issues.push(...createdAt.issues);
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as SourceDocument };
}

export function validateIngestObservation(
  value: unknown,
  path = "observation",
): DomainResult<IngestObservation> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-observation", "Observation must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const id = validateId(value.id, `${path}.id`);
  if (!id.ok) issues.push(...id.issues);
  const docId = validateId(value.sourceDocumentId, `${path}.sourceDocumentId`);
  if (!docId.ok) issues.push(...docId.issues);
  const owner = validateId(value.ownerUserId, `${path}.ownerUserId`);
  if (!owner.ok) issues.push(...owner.issues);
  if (!isNonEmptyString(value.sourceRecordId)) {
    issues.push(
      makeIssue(
        "invalid-observation",
        "sourceRecordId must be non-empty.",
        `${path}.sourceRecordId`,
      ),
    );
  }
  if (!isNonEmptyString(value.provider)) {
    issues.push(
      makeIssue(
        "invalid-observation",
        "provider must be non-empty.",
        `${path}.provider`,
      ),
    );
  }
  if (
    value.externalTransactionId !== undefined &&
    !isNonEmptyString(value.externalTransactionId)
  ) {
    issues.push(
      makeIssue(
        "invalid-observation",
        "externalTransactionId must be non-empty when present.",
        `${path}.externalTransactionId`,
      ),
    );
  }
  if (!isNonEmptyString(value.parserVersion)) {
    issues.push(
      makeIssue(
        "invalid-observation",
        "parserVersion must be non-empty.",
        `${path}.parserVersion`,
      ),
    );
  }
  if (value.accountId !== undefined) {
    const accountId = validateId(value.accountId, `${path}.accountId`);
    if (!accountId.ok) issues.push(...accountId.issues);
  }
  if (
    value.proposedKind !== "income" &&
    value.proposedKind !== "expense" &&
    value.proposedKind !== "transfer-candidate" &&
    value.proposedKind !== "refund-candidate" &&
    value.proposedKind !== "unknown"
  ) {
    issues.push(
      makeIssue(
        "invalid-observation",
        "Proposed kind is not supported.",
        `${path}.proposedKind`,
      ),
    );
  }
  if (value.direction !== "inflow" && value.direction !== "outflow") {
    issues.push(
      makeIssue(
        "invalid-observation",
        'Direction must be "inflow" or "outflow".',
        `${path}.direction`,
      ),
    );
  }
  const amount = validatePositiveMoney(value.amount, `${path}.amount`);
  if (!amount.ok) issues.push(...amount.issues);
  const effectiveDate = parseIsoDate(value.effectiveDate, `${path}.effectiveDate`);
  if (!effectiveDate.ok) issues.push(...effectiveDate.issues);
  if (value.occurredAt !== undefined) {
    const occurredAt = parseIsoTimestamp(value.occurredAt, `${path}.occurredAt`);
    if (!occurredAt.ok) issues.push(...occurredAt.issues);
  }
  if (value.postingDate !== undefined) {
    const postingDate = parseIsoDate(value.postingDate, `${path}.postingDate`);
    if (!postingDate.ok) issues.push(...postingDate.issues);
  }
  if (typeof value.description !== "string") {
    issues.push(
      makeIssue(
        "invalid-observation",
        "Description must be a string.",
        `${path}.description`,
      ),
    );
  }
  if (value.categoryId !== undefined) {
    const categoryId = validateId(value.categoryId, `${path}.categoryId`);
    if (!categoryId.ok) issues.push(...categoryId.issues);
  }
  if (!isPlainObject(value.rawRecord)) {
    issues.push(
      makeIssue(
        "invalid-observation",
        "rawRecord must be an object.",
        `${path}.rawRecord`,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };
  return { ok: true, value: value as unknown as IngestObservation };
}

export interface ReconcileInput {
  readonly observations: readonly IngestObservation[];
  readonly existingEntries: readonly LedgerEntry[];
  readonly existingSourceDocuments: readonly SourceDocument[];
  readonly actorUserId: string;
  readonly access: AccessContext;
}

export interface ReconciliationDecision {
  readonly observationId: string;
  readonly decision: "auto-promote" | "duplicate" | "review";
  readonly reasons: readonly string[];
  readonly candidateEntryIds: readonly string[];
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function entryOwner(
  entry: LedgerEntry,
  access: AccessContext,
): string | undefined {
  return access.accounts.find((account) => account.id === entry.accountId)
    ?.ownerUserId;
}

function hasSourceRecordDuplicate(
  observation: IngestObservation,
  existingEntries: readonly LedgerEntry[],
  access: AccessContext,
): boolean {
  return existingEntries.some(
    (entry) =>
      entry.provenance.kind === "import" &&
      entry.provenance.sourceDocumentId === observation.sourceDocumentId &&
      entry.provenance.sourceRecordId === observation.sourceRecordId &&
      entryOwner(entry, access) === observation.ownerUserId,
  );
}

function hasStableIdDuplicate(
  observation: IngestObservation,
  existingEntries: readonly LedgerEntry[],
  access: AccessContext,
): boolean {
  if (!isNonEmptyString(observation.externalTransactionId)) return false;
  return existingEntries.some(
    (entry) =>
      entry.provenance.kind === "import" &&
      entry.provenance.provider === observation.provider &&
      entry.provenance.externalTransactionId ===
        observation.externalTransactionId &&
      entryOwner(entry, access) === observation.ownerUserId &&
      entry.accountId === observation.accountId,
  );
}

function possibleMatches(
  observation: IngestObservation,
  existingEntries: readonly LedgerEntry[],
): LedgerEntryId[] {
  if (observation.accountId === undefined) return [];
  return existingEntries
    .filter(
      (entry) =>
        entry.accountId === observation.accountId &&
        entry.direction === observation.direction &&
        entry.amount.currency === observation.amount.currency &&
        entry.amount.minorUnits === observation.amount.minorUnits,
    )
    .map((entry) => entry.id)
    .sort(compareStrings);
}

export function reconcileObservations(
  input: ReconcileInput,
): DomainResult<ReconciliationDecision[]> {
  if (input.access.actorUserId !== input.actorUserId) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "access-actor-mismatch",
          "Access context actor must match actorUserId.",
          "access.actorUserId",
        ),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  const seenDocIds = new Set<string>();
  const documentsById = new Map<string, SourceDocument>();
  input.existingSourceDocuments.forEach((document, index) => {
    const valid = validateSourceDocument(
      document,
      `existingSourceDocuments[${index}]`,
    );
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (seenDocIds.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-source-document-id",
          `Duplicate source document ID "${valid.value.id}".`,
          `existingSourceDocuments[${index}].id`,
        ),
      );
    }
    seenDocIds.add(valid.value.id);
    documentsById.set(valid.value.id, valid.value);
  });
  const seenEntryIds = new Set<string>();
  input.existingEntries.forEach((entry, index) => {
    const valid = validateLedgerEntry(entry, `existingEntries[${index}]`);
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (seenEntryIds.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-entry-id",
          `Duplicate existing entry ID "${valid.value.id}".`,
          `existingEntries[${index}].id`,
        ),
      );
    }
    seenEntryIds.add(valid.value.id);
  });

  const validatedObservations: IngestObservation[] = [];
  const seenObservationIds = new Set<string>();
  input.observations.forEach((observation, index) => {
    const valid = validateIngestObservation(
      observation,
      `observations[${index}]`,
    );
    if (!valid.ok) {
      issues.push(...valid.issues);
      return;
    }
    if (seenObservationIds.has(valid.value.id)) {
      issues.push(
        makeIssue(
          "duplicate-observation-id",
          `Duplicate observation ID "${valid.value.id}".`,
          `observations[${index}].id`,
        ),
      );
      return;
    }
    seenObservationIds.add(valid.value.id);
    validatedObservations.push(valid.value);
  });
  if (issues.length > 0) return { ok: false, issues: sortIssues(issues) };

  const sortedObservations = [...validatedObservations].sort((a, b) =>
    compareStrings(a.id, b.id),
  );

  const isAuthorized = (observation: IngestObservation): boolean => {
    if (observation.ownerUserId !== input.actorUserId) return false;
    if (observation.accountId === undefined) return false;
    return (
      resolveAccountAccess(input.access, observation.accountId) === "owner-write"
    );
  };

  const batchDocRecordKeys = new Set<string>();
  const batchStableIdKeys = new Set<string>();
  const decisions: ReconciliationDecision[] = [];

  for (const observation of sortedObservations) {
    if (observation.ownerUserId !== input.actorUserId) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["access-denied"],
        candidateEntryIds: [],
      });
      continue;
    }
    if (observation.accountId === undefined) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["missing-account"],
        candidateEntryIds: [],
      });
      continue;
    }
    if (!isAuthorized(observation)) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["access-denied"],
        candidateEntryIds: [],
      });
      continue;
    }

    const sourceDocument = documentsById.get(observation.sourceDocumentId);
    if (!sourceDocument) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["missing-source-document"],
        candidateEntryIds: [],
      });
      continue;
    }
    if (sourceDocument.ownerUserId !== observation.ownerUserId) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["source-document-owner-mismatch"],
        candidateEntryIds: [],
      });
      continue;
    }
    if (
      sourceDocument.accountId !== undefined &&
      sourceDocument.accountId !== observation.accountId
    ) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["source-document-account-mismatch"],
        candidateEntryIds: [],
      });
      continue;
    }

    const docRecordKey = `${observation.sourceDocumentId}\u0000${observation.sourceRecordId}`;
    const stableIdKey =
      observation.externalTransactionId === undefined
        ? undefined
        : `${observation.ownerUserId}\u0000${observation.accountId}\u0000${observation.provider}\u0000${observation.externalTransactionId}`;

    if (
      batchDocRecordKeys.has(docRecordKey) ||
      hasSourceRecordDuplicate(observation, input.existingEntries, input.access)
    ) {
      decisions.push({
        observationId: observation.id,
        decision: "duplicate",
        reasons: ["duplicate-source-record"],
        candidateEntryIds: [],
      });
      batchDocRecordKeys.add(docRecordKey);
      if (stableIdKey !== undefined) batchStableIdKeys.add(stableIdKey);
      continue;
    }
    if (
      stableIdKey !== undefined &&
      (batchStableIdKeys.has(stableIdKey) ||
        hasStableIdDuplicate(observation, input.existingEntries, input.access))
    ) {
      decisions.push({
        observationId: observation.id,
        decision: "duplicate",
        reasons: ["duplicate-stable-id"],
        candidateEntryIds: [],
      });
      batchDocRecordKeys.add(docRecordKey);
      batchStableIdKeys.add(stableIdKey);
      continue;
    }
    batchDocRecordKeys.add(docRecordKey);
    if (stableIdKey !== undefined) batchStableIdKeys.add(stableIdKey);

    if (observation.proposedKind !== "income" && observation.proposedKind !== "expense") {
      const reason =
        observation.proposedKind === "transfer-candidate"
          ? "transfer-candidate"
          : observation.proposedKind === "refund-candidate"
            ? "refund-candidate"
            : "unknown-kind";
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: [reason],
        candidateEntryIds: [],
      });
      continue;
    }
    const expectedDirection =
      observation.proposedKind === "income" ? "inflow" : "outflow";
    if (observation.direction !== expectedDirection) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["direction-mismatch"],
        candidateEntryIds: [],
      });
      continue;
    }
    const observationAccount = input.access.accounts.find(
      (account) => account.id === observation.accountId,
    );
    if (
      observationAccount !== undefined &&
      observationAccount.currency !== observation.amount.currency
    ) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["account-currency-mismatch"],
        candidateEntryIds: [],
      });
      continue;
    }
    if (
      observation.categoryId !== undefined &&
      input.access.categories !== undefined &&
      !input.access.categories.some(
        (category) => category.id === observation.categoryId,
      )
    ) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["missing-category"],
        candidateEntryIds: [],
      });
      continue;
    }
    if (
      observation.externalTransactionId === undefined ||
      observation.externalTransactionId.trim() === ""
    ) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["missing-stable-id"],
        candidateEntryIds: [],
      });
      continue;
    }

    const candidates = possibleMatches(observation, input.existingEntries);
    if (candidates.length > 0) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["possible-match"],
        candidateEntryIds: candidates,
      });
      continue;
    }

    const hasBatchAmbiguity = sortedObservations.some(
      (other) =>
        other.id !== observation.id &&
        isAuthorized(other) &&
        (other.proposedKind === "income" || other.proposedKind === "expense") &&
        other.externalTransactionId !== undefined &&
        other.externalTransactionId.trim() !== "" &&
        other.accountId === observation.accountId &&
        other.direction === observation.direction &&
        other.amount.currency === observation.amount.currency &&
        other.amount.minorUnits === observation.amount.minorUnits &&
        !(
          other.provider === observation.provider &&
          other.externalTransactionId === observation.externalTransactionId &&
          other.externalTransactionId !== undefined
        ) &&
        !(
          other.sourceDocumentId === observation.sourceDocumentId &&
          other.sourceRecordId === observation.sourceRecordId
        ),
    );
    if (hasBatchAmbiguity) {
      decisions.push({
        observationId: observation.id,
        decision: "review",
        reasons: ["ambiguous-match"],
        candidateEntryIds: [],
      });
      continue;
    }

    decisions.push({
      observationId: observation.id,
      decision: "auto-promote",
      reasons: [],
      candidateEntryIds: [],
    });
  }

  decisions.sort((a, b) => compareStrings(a.observationId, b.observationId));
  return { ok: true, value: decisions };
}

export interface PromoteObservationInput {
  readonly observation: IngestObservation;
  readonly entryId: string;
  readonly actorUserId: string;
  readonly access: AccessContext;
  readonly existingEntries: readonly LedgerEntry[];
  readonly existingSourceDocuments: readonly SourceDocument[];
  readonly recordedAt: string;
}

export function promoteObservation(
  input: PromoteObservationInput,
): DomainResult<LedgerEntry> {
  const observation = validateIngestObservation(input.observation, "observation");
  if (!observation.ok) return observation;
  const entryId = validateId(input.entryId, "entry.id");
  if (!entryId.ok) return entryId;
  const recordedAt = parseIsoTimestamp(input.recordedAt, "entry.recordedAt");
  if (!recordedAt.ok) return recordedAt;

  const reconciliation = reconcileObservations({
    observations: [observation.value],
    existingEntries: input.existingEntries,
    existingSourceDocuments: input.existingSourceDocuments,
    actorUserId: input.actorUserId,
    access: input.access,
  });
  if (!reconciliation.ok) return reconciliation;
  const decision = reconciliation.value[0];
  if (!decision || decision.decision !== "auto-promote") {
    const reasons = decision?.reasons ?? ["review-required"];
    return {
      ok: false,
      issues: reasons.map((reason) =>
        makeIssue(reason, `Observation cannot be auto-promoted (${reason}).`, "observation"),
      ),
    };
  }
  if (input.existingEntries.some((entry) => entry.id === input.entryId)) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "duplicate-entry-id",
          `Entry ID "${input.entryId}" already exists.`,
          "entry.id",
        ),
      ],
    };
  }
  const obs = observation.value;
  const accountId = obs.accountId;
  const externalTransactionId = obs.externalTransactionId;
  if (accountId === undefined || externalTransactionId === undefined) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "observation-not-promotable",
          "Observation is missing required promotion fields.",
          "observation",
        ),
      ],
    };
  }
  const entry: LedgerEntry = {
    id: entryId.value,
    accountId,
    kind: obs.proposedKind === "income" ? "income" : "expense",
    direction: obs.direction,
    amount: obs.amount,
    effectiveDate: obs.effectiveDate,
    ...(obs.occurredAt === undefined ? {} : { occurredAt: obs.occurredAt }),
    ...(obs.postingDate === undefined ? {} : { postingDate: obs.postingDate }),
    description: obs.description,
    ...(obs.categoryId === undefined ? {} : { categoryId: obs.categoryId }),
    recordedAt: recordedAt.value,
    createdBy: input.actorUserId,
    provenance: {
      kind: "import",
      sourceDocumentId: obs.sourceDocumentId,
      observationId: obs.id,
      sourceRecordId: obs.sourceRecordId,
      provider: obs.provider,
      externalTransactionId,
    },
  };
  return validateLedgerEntry(entry, "entry");
}
