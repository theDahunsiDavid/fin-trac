import { parseIsoTimestamp } from "./dates";
import { validateId } from "./ids";
import {
  validateAccountShare,
  validateCategory,
  validateFinancialAccount,
  validatePayee,
  validateWorkspaceMembership,
  type AccountShare,
  type Category,
  type FinancialAccount,
  type Payee,
  type Workspace,
  type WorkspaceMembership,
} from "./ownership";
import {
  makeIssue,
  type DomainIssue,
  type DomainResult,
} from "./result";

export type AccountAccess = "owner-write" | "shared-read" | "none";

export type AccessView =
  | { readonly kind: "personal" }
  | { readonly kind: "workspace"; readonly workspaceId: string };

export interface AccessContext {
  readonly actorUserId: string;
  readonly workspaces: readonly Workspace[];
  readonly memberships: readonly WorkspaceMembership[];
  readonly accounts: readonly FinancialAccount[];
  readonly shares: readonly AccountShare[];
  readonly categories?: readonly Category[];
  readonly payees?: readonly Payee[];
}

function compareById<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function workspaceExists(ctx: AccessContext, workspaceId: string): boolean {
  return ctx.workspaces.some((workspace) => workspace.id === workspaceId);
}

function isActiveValidMembership(membership: WorkspaceMembership): boolean {
  return (
    membership.status === "active" &&
    membership.revokedAt === undefined &&
    validateWorkspaceMembership(membership).ok
  );
}

function hasActiveMembership(
  ctx: AccessContext,
  workspaceId: string,
  userId: string,
): boolean {
  if (!workspaceExists(ctx, workspaceId)) return false;
  return ctx.memberships.some(
    (membership) =>
      membership.workspaceId === workspaceId &&
      membership.userId === userId &&
      isActiveValidMembership(membership),
  );
}

function isActiveValidShare(
  ctx: AccessContext,
  share: AccountShare,
  account: FinancialAccount,
): boolean {
  return (
    share.accountId === account.id &&
    share.access === "read" &&
    share.revokedAt === undefined &&
    share.sharedByUserId === account.ownerUserId &&
    validateAccountShare(share).ok &&
    workspaceExists(ctx, share.workspaceId)
  );
}

export function resolveAccountAccess(
  ctx: AccessContext,
  accountId: string,
): AccountAccess {
  const account = ctx.accounts.find((candidate) => candidate.id === accountId);
  if (!account) return "none";
  if (account.ownerUserId === ctx.actorUserId) return "owner-write";
  const shared = ctx.shares.some(
    (share) =>
      isActiveValidShare(ctx, share, account) &&
      hasActiveMembership(ctx, share.workspaceId, ctx.actorUserId),
  );
  return shared ? "shared-read" : "none";
}

export function visibleAccounts(
  ctx: AccessContext,
  view: AccessView,
): FinancialAccount[] {
  if (view.kind === "personal") {
    return ctx.accounts
      .filter((account) => account.ownerUserId === ctx.actorUserId)
      .sort(compareById);
  }
  if (!hasActiveMembership(ctx, view.workspaceId, ctx.actorUserId)) {
    return [];
  }
  const visibleIds = new Set<string>();
  for (const account of ctx.accounts) {
    const hasShare = ctx.shares.some(
      (share) =>
        isActiveValidShare(ctx, share, account) &&
        share.workspaceId === view.workspaceId,
    );
    if (hasShare) visibleIds.add(account.id);
  }
  return ctx.accounts
    .filter((account) => visibleIds.has(account.id))
    .sort(compareById);
}

export function checkAccountWrite(
  ctx: AccessContext,
  accountId: string,
): DomainResult<FinancialAccount> {
  if (resolveAccountAccess(ctx, accountId) !== "owner-write") {
    return {
      ok: false,
      issues: [
        makeIssue(
          "account-write-denied",
          "Only the account owner can write to this account.",
          "accountId",
        ),
      ],
    };
  }
  const account = ctx.accounts.find((candidate) => candidate.id === accountId);
  if (!account) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "account-write-denied",
          "Only the account owner can write to this account.",
          "accountId",
        ),
      ],
    };
  }
  return { ok: true, value: account };
}

export function canAdministerWorkspace(
  ctx: AccessContext,
  workspaceId: string,
): boolean {
  const workspace = ctx.workspaces.find(
    (candidate) => candidate.id === workspaceId,
  );
  if (!workspace) return false;
  if (workspace.ownerUserId !== ctx.actorUserId) return false;
  return ctx.memberships.some(
    (membership) =>
      membership.workspaceId === workspaceId &&
      membership.userId === ctx.actorUserId &&
      membership.role === "owner" &&
      isActiveValidMembership(membership),
  );
}

function visibleCollectionOwners(
  ctx: AccessContext,
  view: AccessView,
): Set<string> {
  const owners = new Set<string>();
  for (const account of visibleAccounts(ctx, view)) {
    owners.add(account.ownerUserId);
  }
  return owners;
}

export function visibleCategories(
  ctx: AccessContext,
  view: AccessView,
): Category[] {
  const owners =
    view.kind === "personal"
      ? new Set([ctx.actorUserId])
      : visibleCollectionOwners(ctx, view);
  return (ctx.categories ?? [])
    .filter((category) => owners.has(category.ownerUserId))
    .sort(compareById);
}

export function visiblePayees(ctx: AccessContext, view: AccessView): Payee[] {
  const owners =
    view.kind === "personal"
      ? new Set([ctx.actorUserId])
      : visibleCollectionOwners(ctx, view);
  return (ctx.payees ?? [])
    .filter((payee) => owners.has(payee.ownerUserId))
    .sort(compareById);
}

export function checkCategoryWrite(
  actorUserId: string,
  category: Category,
): DomainResult<Category> {
  const valid = validateCategory(category);
  if (!valid.ok) return valid;
  if (valid.value.ownerUserId !== actorUserId) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "collection-write-denied",
          "Only the collection owner can mutate this category.",
          "category.ownerUserId",
        ),
      ],
    };
  }
  return valid;
}

export function checkPayeeWrite(
  actorUserId: string,
  payee: Payee,
): DomainResult<Payee> {
  const valid = validatePayee(payee);
  if (!valid.ok) return valid;
  if (valid.value.ownerUserId !== actorUserId) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "collection-write-denied",
          "Only the collection owner can mutate this payee.",
          "payee.ownerUserId",
        ),
      ],
    };
  }
  return valid;
}

export interface CreateAccountShareInput {
  readonly id: string;
  readonly account: FinancialAccount;
  readonly workspaceId: string;
  readonly sharedByUserId: string;
  readonly sharedAt: string;
}

export function createAccountShare(
  input: CreateAccountShareInput,
): DomainResult<AccountShare> {
  const issues: DomainIssue[] = [];
  const account = validateFinancialAccount(input.account);
  if (!account.ok) issues.push(...account.issues);
  const id = validateId(input.id, "share.id");
  if (!id.ok) issues.push(...id.issues);
  const workspaceId = validateId(input.workspaceId, "share.workspaceId");
  if (!workspaceId.ok) issues.push(...workspaceId.issues);
  const sharedBy = validateId(input.sharedByUserId, "share.sharedByUserId");
  if (!sharedBy.ok) issues.push(...sharedBy.issues);
  const sharedAt = parseIsoTimestamp(input.sharedAt, "share.sharedAt");
  if (!sharedAt.ok) issues.push(...sharedAt.issues);
  if (issues.length > 0) return { ok: false, issues };

  if (!account.ok) return { ok: false, issues };
  if (account.value.ownerUserId !== input.sharedByUserId) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "share-denied",
          "Only the account owner can share the account.",
          "share.sharedByUserId",
        ),
      ],
    };
  }
  const share = validateAccountShare({
    id: input.id,
    accountId: account.value.id,
    workspaceId: input.workspaceId,
    sharedByUserId: input.sharedByUserId,
    access: "read",
    sharedAt: input.sharedAt,
  });
  return share;
}

export function revokeAccountShare(
  share: AccountShare,
  revokedAt: string,
): DomainResult<AccountShare> {
  const valid = validateAccountShare(share);
  if (!valid.ok) return valid;
  if (valid.value.revokedAt !== undefined) {
    return {
      ok: false,
      issues: [
        makeIssue(
          "share-already-revoked",
          "Only active shares can be revoked.",
          "share.revokedAt",
        ),
      ],
    };
  }
  const timestamp = parseIsoTimestamp(revokedAt, "revokedAt");
  if (!timestamp.ok) return timestamp;
  return {
    ok: true,
    value: { ...valid.value, revokedAt: timestamp.value },
  };
}
