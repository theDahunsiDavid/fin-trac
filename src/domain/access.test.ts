import { describe, expect, it } from "vitest";
import {
  canAdministerWorkspace,
  checkAccountWrite,
  checkCategoryWrite,
  checkPayeeWrite,
  createAccountShare,
  resolveAccountAccess,
  revokeAccountShare,
  visibleAccounts,
  visibleCategories,
  visiblePayees,
  type AccessContext,
} from "./access";
import type {
  AccountShare,
  Category,
  FinancialAccount,
  Payee,
  Workspace,
  WorkspaceMembership,
} from "./ownership";

const createdAt = "2025-01-01T00:00:00Z";

function account(id: string, ownerUserId: string): FinancialAccount {
  return {
    id,
    ownerUserId,
    name: `Account ${id}`,
    kind: "bank",
    currency: "NGN",
    status: "active",
    createdAt,
  };
}

function membership(
  id: string,
  workspaceId: string,
  userId: string,
  role: "owner" | "member",
  status: "active" | "revoked" = "active",
): WorkspaceMembership {
  return {
    id,
    workspaceId,
    userId,
    role,
    status,
    grantedAt: createdAt,
    ...(status === "revoked" ? { revokedAt: createdAt } : {}),
  };
}

function share(
  id: string,
  accountId: string,
  workspaceId: string,
  sharedByUserId: string,
  revokedAt?: string,
): AccountShare {
  return {
    id,
    accountId,
    workspaceId,
    sharedByUserId,
    access: "read",
    sharedAt: createdAt,
    ...(revokedAt === undefined ? {} : { revokedAt }),
  };
}

const workspaces: Workspace[] = [
  {
    id: "workspace-1",
    ownerUserId: "alice",
    name: "Alice Workspace",
    reportingCurrency: "NGN",
    createdAt,
  },
  {
    id: "workspace-2",
    ownerUserId: "bob",
    name: "Bob Workspace",
    reportingCurrency: "USD",
    createdAt,
  },
];

const accounts: FinancialAccount[] = [
  account("account-b", "alice"),
  account("account-a", "alice"),
  account("account-c", "bob"),
];

const categories: Category[] = [
  { id: "cat-b", ownerUserId: "alice", name: "Food" },
  { id: "cat-a", ownerUserId: "alice", name: "Transport" },
  { id: "cat-c", ownerUserId: "bob", name: "Rent" },
];

const payees: Payee[] = [
  { id: "payee-b", ownerUserId: "alice", name: "Market" },
  { id: "payee-c", ownerUserId: "bob", name: "Landlord" },
];

function context(
  actorUserId: string,
  overrides: Partial<AccessContext> = {},
): AccessContext {
  return {
    actorUserId,
    workspaces,
    memberships: [
      membership("m-1", "workspace-1", "alice", "owner"),
      membership("m-2", "workspace-1", "bob", "member"),
      membership("m-3", "workspace-2", "bob", "owner"),
    ],
    accounts,
    shares: [
      share("share-1", "account-a", "workspace-1", "alice"),
      share("share-2", "account-c", "workspace-1", "bob"),
    ],
    categories,
    payees,
    ...overrides,
  };
}

describe("account access resolution", () => {
  it("grants owners write access", () => {
    const ctx = context("alice");
    expect(resolveAccountAccess(ctx, "account-a")).toBe("owner-write");
    expect(resolveAccountAccess(ctx, "missing")).toBe("none");
  });

  it("grants read access only through an active valid share and active membership", () => {
    expect(resolveAccountAccess(context("bob"), "account-a")).toBe("shared-read");
    expect(resolveAccountAccess(context("alice"), "account-c")).toBe("shared-read");
  });

  it("denies revoked shares, revoked memberships, invalid shares, and foreign shares", () => {
    expect(
      resolveAccountAccess(
        context("bob", {
          shares: [share("share-1", "account-a", "workspace-1", "alice", createdAt)],
        }),
        "account-a",
      ),
    ).toBe("none");
    expect(
      resolveAccountAccess(
        context("bob", {
          memberships: [
            membership("m-1", "workspace-1", "alice", "owner"),
            membership("m-2", "workspace-1", "bob", "member", "revoked"),
          ],
        }),
        "account-a",
      ),
    ).toBe("none");
    expect(
      resolveAccountAccess(
        context("bob", {
          shares: [share("share-1", "account-a", "workspace-1", "bob")],
        }),
        "account-a",
      ),
    ).toBe("none");
    expect(
      resolveAccountAccess(
        context("bob", {
          shares: [share("share-1", "account-a", "missing-workspace", "alice")],
        }),
        "account-a",
      ),
    ).toBe("none");
  });

  it("returns denied for write checks on shared or missing accounts", () => {
    const ctx = context("bob");
    const shared = checkAccountWrite(ctx, "account-a");
    expect(shared.ok).toBe(false);
    if (!shared.ok) expect(shared.issues[0].code).toBe("account-write-denied");
    expect(checkAccountWrite(ctx, "missing").ok).toBe(false);
    const owned = checkAccountWrite(context("alice"), "account-b");
    expect(owned.ok).toBe(true);
    if (owned.ok) expect(owned.value.id).toBe("account-b");
  });

  it("lists visible accounts per view sorted by id", () => {
    expect(visibleAccounts(context("alice"), { kind: "personal" })).toEqual([
      account("account-a", "alice"),
      account("account-b", "alice"),
    ]);
    expect(
      visibleAccounts(context("bob"), { kind: "personal" }),
    ).toEqual([account("account-c", "bob")]);
    expect(
      visibleAccounts(context("bob"), { kind: "workspace", workspaceId: "workspace-1" }),
    ).toEqual([account("account-a", "alice"), account("account-c", "bob")]);
    expect(
      visibleAccounts(context("carol"), { kind: "workspace", workspaceId: "workspace-1" }),
    ).toEqual([]);
  });

  it("removes visibility when a share is revoked", () => {
    const ctx = context("bob", {
      shares: [
        share("share-1", "account-a", "workspace-1", "alice", createdAt),
        share("share-2", "account-c", "workspace-1", "bob"),
      ],
    });
    expect(
      visibleAccounts(ctx, { kind: "workspace", workspaceId: "workspace-1" }),
    ).toEqual([account("account-c", "bob")]);
  });
});

describe("workspace administration", () => {
  it("requires workspace ownership and an active owner membership", () => {
    const alice = context("alice");
    expect(canAdministerWorkspace(alice, "workspace-1")).toBe(true);
    expect(canAdministerWorkspace(alice, "workspace-2")).toBe(false);
    expect(canAdministerWorkspace(alice, "missing")).toBe(false);

    const bob = context("bob");
    expect(canAdministerWorkspace(bob, "workspace-1")).toBe(false);
    expect(canAdministerWorkspace(bob, "workspace-2")).toBe(true);

    const aliceWithoutActiveOwner = context("alice", {
      memberships: [
        membership("m-1", "workspace-1", "alice", "owner", "revoked"),
      ],
    });
    expect(canAdministerWorkspace(aliceWithoutActiveOwner, "workspace-1")).toBe(
      false,
    );

    const aliceAsMember = context("alice", {
      memberships: [membership("m-1", "workspace-1", "alice", "member")],
    });
    expect(canAdministerWorkspace(aliceAsMember, "workspace-1")).toBe(false);
  });
});

describe("collection visibility and mutation policy", () => {
  it("shows owner collections read-only in the personal view", () => {
    const ctx = context("alice");
    expect(visibleCategories(ctx, { kind: "personal" })).toEqual([
      categories[1],
      categories[0],
    ]);
    expect(visiblePayees(ctx, { kind: "personal" })).toEqual([payees[0]]);
  });

  it("derives workspace-visible collections from owners of shared accounts", () => {
    const ctx = context("bob");
    expect(
      visibleCategories(ctx, { kind: "workspace", workspaceId: "workspace-1" }),
    ).toEqual([categories[1], categories[0], categories[2]]);

    const onlyBobShared = context("alice", {
      shares: [share("share-2", "account-c", "workspace-1", "bob")],
    });
    expect(
      visibleCategories(onlyBobShared, {
        kind: "workspace",
        workspaceId: "workspace-1",
      }),
    ).toEqual([categories[2]]);
    expect(
      visiblePayees(onlyBobShared, {
        kind: "workspace",
        workspaceId: "workspace-1",
      }),
    ).toEqual([payees[1]]);
  });

  it("denies mutation of another owner's categories and payees", () => {
    expect(checkCategoryWrite("alice", categories[0])).toEqual({
      ok: true,
      value: categories[0],
    });
    const deniedCategory = checkCategoryWrite("bob", categories[0]);
    expect(deniedCategory.ok).toBe(false);
    if (!deniedCategory.ok) {
      expect(deniedCategory.issues[0].code).toBe("collection-write-denied");
    }
    const deniedPayee = checkPayeeWrite("bob", payees[0]);
    expect(deniedPayee.ok).toBe(false);
    if (!deniedPayee.ok) {
      expect(deniedPayee.issues[0].code).toBe("collection-write-denied");
    }
  });
});

describe("share creation and revocation", () => {
  it("allows only the account owner to share and always read-only", () => {
    const created = createAccountShare({
      id: "share-new",
      account: accounts[2],
      workspaceId: "workspace-1",
      sharedByUserId: "bob",
      sharedAt: createdAt,
    });
    expect(created).toEqual({
      ok: true,
      value: {
        id: "share-new",
        accountId: "account-c",
        workspaceId: "workspace-1",
        sharedByUserId: "bob",
        access: "read",
        sharedAt: createdAt,
      },
    });
    const denied = createAccountShare({
      id: "share-new",
      account: accounts[2],
      workspaceId: "workspace-1",
      sharedByUserId: "alice",
      sharedAt: createdAt,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.issues[0].code).toBe("share-denied");
  });

  it("revokes only active shares", () => {
    const revoked = revokeAccountShare(
      share("share-1", "account-a", "workspace-1", "alice"),
      "2025-02-01T00:00:00Z",
    );
    expect(revoked).toEqual({
      ok: true,
      value: share(
        "share-1",
        "account-a",
        "workspace-1",
        "alice",
        "2025-02-01T00:00:00Z",
      ),
    });
    const again = revokeAccountShare(
      share("share-1", "account-a", "workspace-1", "alice", createdAt),
      "2025-02-02T00:00:00Z",
    );
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.issues[0].code).toBe("share-already-revoked");
    expect(
      revokeAccountShare(
        share("share-1", "account-a", "workspace-1", "alice"),
        "not-a-timestamp",
      ).ok,
    ).toBe(false);
  });
});

describe("access regression hardening", () => {
  it("shows personal categories and payees even when the actor has no owned accounts", () => {
    const ctx = context("alice", { accounts: [], shares: [] });
    expect(visibleAccounts(ctx, { kind: "personal" })).toEqual([]);
    expect(visibleCategories(ctx, { kind: "personal" })).toEqual([
      categories[1],
      categories[0],
    ]);
    expect(visiblePayees(ctx, { kind: "personal" })).toEqual([payees[0]]);
    expect(
      visibleCategories(ctx, { kind: "workspace", workspaceId: "workspace-1" }),
    ).toEqual([]);
  });

  it("denies access for malformed active memberships and malformed shares", () => {
    const malformedMembership = {
      ...membership("m-2", "workspace-1", "bob", "member", "active"),
      revokedAt: createdAt,
    };
    const malformedShare = {
      ...share("share-1", "account-a", "workspace-1", "alice"),
      sharedAt: "not-a-timestamp",
    };
    const ctx = context("bob", {
      memberships: [
        membership("m-1", "workspace-1", "alice", "owner"),
        malformedMembership,
      ],
      shares: [malformedShare],
    });
    expect(resolveAccountAccess(ctx, "account-a")).toBe("none");
    expect(
      visibleAccounts(ctx, { kind: "workspace", workspaceId: "workspace-1" }),
    ).toEqual([]);

    const malformedOwner = context("alice", {
      memberships: [
        {
          ...membership("m-1", "workspace-1", "alice", "owner", "active"),
          revokedAt: createdAt,
        },
      ],
    });
    expect(canAdministerWorkspace(malformedOwner, "workspace-1")).toBe(false);
  });
});
