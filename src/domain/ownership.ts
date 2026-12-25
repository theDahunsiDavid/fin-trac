import { parseIsoTimestamp } from "./dates";
import {
  validateCurrencyCode,
  validateMoney,
  type CurrencyCode,
  type Money,
} from "./money";
import { validateId } from "./ids";
import {
  makeIssue,
  type DomainIssue,
  type DomainResult,
} from "./result";

export type WorkspaceRole = "owner" | "member";
export type MembershipStatus = "active" | "revoked";
export type AccountKind = "bank" | "cash" | "wallet" | "credit" | "loan";
export type AccountClass = "asset" | "liability";
export type AccountStatus = "active" | "closed";

export interface Workspace {
  id: string;
  ownerUserId: string;
  name: string;
  reportingCurrency: CurrencyCode;
  createdAt: string;
}

export interface WorkspaceMembership {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  status: MembershipStatus;
  grantedAt: string;
  revokedAt?: string;
}

export interface OpeningBalance {
  direction: "inflow" | "outflow";
  amount: Money;
}

export interface FinancialAccount {
  id: string;
  ownerUserId: string;
  name: string;
  kind: AccountKind;
  currency: CurrencyCode;
  openingBalance?: OpeningBalance;
  status: AccountStatus;
  createdAt: string;
}

export interface AccountShare {
  id: string;
  accountId: string;
  workspaceId: string;
  sharedByUserId: string;
  access: "read";
  sharedAt: string;
  revokedAt?: string;
}

export type CategoryProvenance =
  | { kind: "manual" }
  | {
      kind: "legacy-backup";
      sourceDocumentId: string;
      legacyCategoryId: string;
      rawRecord: Record<string, unknown>;
    };

export interface Category {
  id: string;
  ownerUserId: string;
  name: string;
  color?: string;
  aliases?: string[];
  createdAt?: string;
  updatedAt?: string;
  provenance?: CategoryProvenance;
}

export interface Payee {
  id: string;
  ownerUserId: string;
  name: string;
  aliases?: string[];
  createdAt?: string;
  updatedAt?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateIdField(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  const result = validateId(value, path);
  if (!result.ok) issues.push(...result.issues);
}

function validateTimestampField(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  const result = parseIsoTimestamp(value, path);
  if (!result.ok) issues.push(...result.issues);
}

export function accountClassForKind(kind: AccountKind): AccountClass {
  return kind === "bank" || kind === "cash" || kind === "wallet"
    ? "asset"
    : "liability";
}

export function validateWorkspace(
  value: unknown,
  path = "workspace",
): DomainResult<Workspace> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-workspace", "Workspace must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdField(value.id, `${path}.id`, issues);
  validateIdField(value.ownerUserId, `${path}.ownerUserId`, issues);
  if (!nonEmptyString(value.name)) {
    issues.push(
      makeIssue(
        "invalid-workspace",
        "Workspace name must be non-empty.",
        `${path}.name`,
      ),
    );
  }
  const currency = validateCurrencyCode(
    value.reportingCurrency,
    `${path}.reportingCurrency`,
  );
  if (!currency.ok) issues.push(...currency.issues);
  validateTimestampField(value.createdAt, `${path}.createdAt`, issues);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as unknown as Workspace };
}

export function validateWorkspaceMembership(
  value: unknown,
  path = "membership",
): DomainResult<WorkspaceMembership> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-membership", "Membership must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdField(value.id, `${path}.id`, issues);
  validateIdField(value.workspaceId, `${path}.workspaceId`, issues);
  validateIdField(value.userId, `${path}.userId`, issues);
  if (value.role !== "owner" && value.role !== "member") {
    issues.push(
      makeIssue(
        "invalid-membership",
        'Membership role must be "owner" or "member".',
        `${path}.role`,
      ),
    );
  }
  if (value.status !== "active" && value.status !== "revoked") {
    issues.push(
      makeIssue(
        "invalid-membership",
        'Membership status must be "active" or "revoked".',
        `${path}.status`,
      ),
    );
  }
  validateTimestampField(value.grantedAt, `${path}.grantedAt`, issues);
  if (value.revokedAt !== undefined) {
    validateTimestampField(value.revokedAt, `${path}.revokedAt`, issues);
  }
  if (value.status === "active" && value.revokedAt !== undefined) {
    issues.push(
      makeIssue(
        "invalid-membership",
        "Active membership must not have a revokedAt timestamp.",
        `${path}.revokedAt`,
      ),
    );
  }
  if (value.status === "revoked" && value.revokedAt === undefined) {
    issues.push(
      makeIssue(
        "invalid-membership",
        "Revoked membership must record revokedAt.",
        `${path}.revokedAt`,
      ),
    );
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as unknown as WorkspaceMembership };
}

export function revokeWorkspaceMembership(
  membership: WorkspaceMembership,
  revokedAt: string,
): DomainResult<WorkspaceMembership> {
  const valid = validateWorkspaceMembership(membership);
  if (!valid.ok) return valid;
  if (valid.value.status !== "active") {
    return {
      ok: false,
      issues: [
        makeIssue(
          "membership-not-active",
          "Only active memberships can be revoked.",
          "membership.status",
        ),
      ],
    };
  }
  const timestamp = parseIsoTimestamp(revokedAt, "revokedAt");
  if (!timestamp.ok) return timestamp;
  return {
    ok: true,
    value: {
      ...valid.value,
      status: "revoked",
      revokedAt: timestamp.value,
    },
  };
}

export function validateFinancialAccount(
  value: unknown,
  path = "account",
): DomainResult<FinancialAccount> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [
        makeIssue("invalid-account", "Financial account must be an object.", path),
      ],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdField(value.id, `${path}.id`, issues);
  validateIdField(value.ownerUserId, `${path}.ownerUserId`, issues);
  if (!nonEmptyString(value.name)) {
    issues.push(
      makeIssue(
        "invalid-account",
        "Account name must be non-empty.",
        `${path}.name`,
      ),
    );
  }
  if (
    value.kind !== "bank" &&
    value.kind !== "cash" &&
    value.kind !== "wallet" &&
    value.kind !== "credit" &&
    value.kind !== "loan"
  ) {
    issues.push(
      makeIssue("invalid-account", "Account kind is not supported.", `${path}.kind`),
    );
  }
  const currency = validateCurrencyCode(value.currency, `${path}.currency`);
  if (!currency.ok) issues.push(...currency.issues);

  if (value.openingBalance !== undefined) {
    const opening = value.openingBalance;
    if (!isPlainObject(opening)) {
      issues.push(
        makeIssue(
          "invalid-opening-balance",
          "Opening balance must be an object.",
          `${path}.openingBalance`,
        ),
      );
    } else {
      if (opening.direction !== "inflow" && opening.direction !== "outflow") {
        issues.push(
          makeIssue(
            "invalid-opening-balance",
            'Opening balance direction must be "inflow" or "outflow".',
            `${path}.openingBalance.direction`,
          ),
        );
      }
      const amount = validateMoney(
        opening.amount,
        `${path}.openingBalance.amount`,
      );
      if (!amount.ok) {
        issues.push(...amount.issues);
      } else if (
        currency.ok &&
        amount.value.currency !== currency.value.code
      ) {
        issues.push(
          makeIssue(
            "currency-mismatch",
            "Opening balance currency must match the account currency.",
            `${path}.openingBalance.amount.currency`,
          ),
        );
      }
    }
  }
  if (value.status !== "active" && value.status !== "closed") {
    issues.push(
      makeIssue(
        "invalid-account",
        'Account status must be "active" or "closed".',
        `${path}.status`,
      ),
    );
  }
  validateTimestampField(value.createdAt, `${path}.createdAt`, issues);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as unknown as FinancialAccount };
}

export function validateAccountShare(
  value: unknown,
  path = "share",
): DomainResult<AccountShare> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-share", "Account share must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdField(value.id, `${path}.id`, issues);
  validateIdField(value.accountId, `${path}.accountId`, issues);
  validateIdField(value.workspaceId, `${path}.workspaceId`, issues);
  validateIdField(value.sharedByUserId, `${path}.sharedByUserId`, issues);
  if (value.access !== "read") {
    issues.push(
      makeIssue(
        "invalid-share",
        'Account share access must be "read".',
        `${path}.access`,
      ),
    );
  }
  validateTimestampField(value.sharedAt, `${path}.sharedAt`, issues);
  if (value.revokedAt !== undefined) {
    validateTimestampField(value.revokedAt, `${path}.revokedAt`, issues);
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as unknown as AccountShare };
}

function validateOptionalAliases(
  value: unknown,
  path: string,
  issues: DomainIssue[],
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push(
      makeIssue("invalid-aliases", "Aliases must be an array of strings.", path),
    );
    return;
  }
  const aliases = Array.from(value as unknown[]);
  for (let index = 0; index < aliases.length; index += 1) {
    const alias = aliases[index];
    if (!nonEmptyString(alias)) {
      issues.push(
        makeIssue(
          "invalid-aliases",
          "Alias must be a non-empty string.",
          `${path}[${index}]`,
        ),
      );
    }
  }
}

export function validateCategory(
  value: unknown,
  path = "category",
): DomainResult<Category> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-category", "Category must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdField(value.id, `${path}.id`, issues);
  validateIdField(value.ownerUserId, `${path}.ownerUserId`, issues);
  if (!nonEmptyString(value.name)) {
    issues.push(
      makeIssue(
        "invalid-category",
        "Category name must be non-empty.",
        `${path}.name`,
      ),
    );
  }
  if (value.color !== undefined && !nonEmptyString(value.color)) {
    issues.push(
      makeIssue(
        "invalid-category",
        "Category color must be a non-empty string when present.",
        `${path}.color`,
      ),
    );
  }
  validateOptionalAliases(value.aliases, `${path}.aliases`, issues);
  if (value.createdAt !== undefined) {
    validateTimestampField(value.createdAt, `${path}.createdAt`, issues);
  }
  if (value.updatedAt !== undefined) {
    validateTimestampField(value.updatedAt, `${path}.updatedAt`, issues);
  }
  if (value.provenance !== undefined) {
    const provenance = value.provenance;
    if (!isPlainObject(provenance)) {
      issues.push(
        makeIssue(
          "invalid-category-provenance",
          "Category provenance must be an object.",
          `${path}.provenance`,
        ),
      );
    } else if (provenance.kind === "manual") {
      // Manual provenance carries no extra fields to validate.
    } else if (provenance.kind === "legacy-backup") {
      validateIdField(
        provenance.sourceDocumentId,
        `${path}.provenance.sourceDocumentId`,
        issues,
      );
      if (!nonEmptyString(provenance.legacyCategoryId)) {
        issues.push(
          makeIssue(
            "invalid-category-provenance",
            "Legacy category ID must be non-empty.",
            `${path}.provenance.legacyCategoryId`,
          ),
        );
      }
      if (!isPlainObject(provenance.rawRecord)) {
        issues.push(
          makeIssue(
            "invalid-category-provenance",
            "Legacy raw record must be an object.",
            `${path}.provenance.rawRecord`,
          ),
        );
      }
    } else {
      issues.push(
        makeIssue(
          "invalid-category-provenance",
          "Category provenance kind is not supported.",
          `${path}.provenance.kind`,
        ),
      );
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as unknown as Category };
}

export function validatePayee(
  value: unknown,
  path = "payee",
): DomainResult<Payee> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issues: [makeIssue("invalid-payee", "Payee must be an object.", path)],
    };
  }
  const issues: DomainIssue[] = [];
  validateIdField(value.id, `${path}.id`, issues);
  validateIdField(value.ownerUserId, `${path}.ownerUserId`, issues);
  if (!nonEmptyString(value.name)) {
    issues.push(
      makeIssue("invalid-payee", "Payee name must be non-empty.", `${path}.name`),
    );
  }
  validateOptionalAliases(value.aliases, `${path}.aliases`, issues);
  if (value.createdAt !== undefined) {
    validateTimestampField(value.createdAt, `${path}.createdAt`, issues);
  }
  if (value.updatedAt !== undefined) {
    validateTimestampField(value.updatedAt, `${path}.updatedAt`, issues);
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: value as unknown as Payee };
}
