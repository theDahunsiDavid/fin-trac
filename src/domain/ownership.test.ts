import { describe, expect, it } from "vitest";
import {
  accountClassForKind,
  revokeWorkspaceMembership,
  validateAccountShare,
  validateCategory,
  validateFinancialAccount,
  validatePayee,
  validateWorkspace,
  validateWorkspaceMembership,
  type AccountShare,
  type Category,
  type FinancialAccount,
  type Payee,
  type Workspace,
  type WorkspaceMembership,
} from "./ownership";

const createdAt = "2025-01-01T00:00:00Z";

const workspace: Workspace = {
  id: "workspace-1",
  ownerUserId: "user-1",
  name: "Household",
  reportingCurrency: "NGN",
  createdAt,
};

const activeMembership: WorkspaceMembership = {
  id: "membership-1",
  workspaceId: "workspace-1",
  userId: "user-1",
  role: "owner",
  status: "active",
  grantedAt: createdAt,
};

const account: FinancialAccount = {
  id: "account-1",
  ownerUserId: "user-1",
  name: "GT Bank",
  kind: "bank",
  currency: "NGN",
  openingBalance: { direction: "inflow", amount: { currency: "NGN", minorUnits: "0" } },
  status: "active",
  createdAt,
};

const share: AccountShare = {
  id: "share-1",
  accountId: "account-1",
  workspaceId: "workspace-1",
  sharedByUserId: "user-1",
  access: "read",
  sharedAt: createdAt,
};

const category: Category = {
  id: "category-1",
  ownerUserId: "user-1",
  name: "Food",
  color: "emerald-400",
  createdAt,
};

const payee: Payee = {
  id: "payee-1",
  ownerUserId: "user-1",
  name: "Market",
  createdAt,
};

describe("ownership entities", () => {
  it("validates workspaces and supported reporting currencies", () => {
    expect(validateWorkspace(workspace)).toEqual({ ok: true, value: workspace });
    expect(validateWorkspace({ ...workspace, name: "  " }).ok).toBe(false);
    expect(validateWorkspace({ ...workspace, reportingCurrency: "XYZ" }).ok).toBe(
      false,
    );
    expect(validateWorkspace({ ...workspace, createdAt: "not-a-date" }).ok).toBe(
      false,
    );
  });

  it("validates memberships and revokes active memberships only", () => {
    expect(validateWorkspaceMembership(activeMembership)).toEqual({
      ok: true,
      value: activeMembership,
    });
    expect(
      validateWorkspaceMembership({ ...activeMembership, role: "admin" }).ok,
    ).toBe(false);
    expect(
      validateWorkspaceMembership({
        ...activeMembership,
        status: "revoked",
      }).ok,
    ).toBe(false);
    expect(
      validateWorkspaceMembership({
        ...activeMembership,
        status: "active",
        revokedAt: createdAt,
      }).ok,
    ).toBe(false);

    const revoked = revokeWorkspaceMembership(
      activeMembership,
      "2025-02-01T00:00:00Z",
    );
    expect(revoked).toEqual({
      ok: true,
      value: {
        ...activeMembership,
        status: "revoked",
        revokedAt: "2025-02-01T00:00:00Z",
      },
    });
    const again = revokeWorkspaceMembership(
      { ...activeMembership, status: "revoked", revokedAt: createdAt },
      "2025-02-02T00:00:00Z",
    );
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.issues[0].code).toBe("membership-not-active");
    expect(
      revokeWorkspaceMembership(activeMembership, "2025-02-01").ok,
    ).toBe(false);
  });

  it("maps account kinds to asset or liability classes", () => {
    expect(accountClassForKind("bank")).toBe("asset");
    expect(accountClassForKind("cash")).toBe("asset");
    expect(accountClassForKind("wallet")).toBe("asset");
    expect(accountClassForKind("credit")).toBe("liability");
    expect(accountClassForKind("loan")).toBe("liability");
  });

  it("validates financial accounts and opening balance constraints", () => {
    expect(validateFinancialAccount(account)).toEqual({
      ok: true,
      value: account,
    });
    expect(
      validateFinancialAccount({
        ...account,
        openingBalance: undefined,
      }),
    ).toEqual({
      ok: true,
      value: { ...account, openingBalance: undefined },
    });
    expect(validateFinancialAccount({ ...account, currency: "XYZ" }).ok).toBe(false);
    expect(validateFinancialAccount({ ...account, kind: "crypto" }).ok).toBe(false);
    expect(
      validateFinancialAccount({
        ...account,
        openingBalance: {
          direction: "outflow",
          amount: { currency: "USD", minorUnits: "100" },
        },
      }).ok,
    ).toBe(false);
    expect(
      validateFinancialAccount({
        ...account,
        openingBalance: {
          direction: "sideways",
          amount: { currency: "NGN", minorUnits: "0" },
        },
      }).ok,
    ).toBe(false);
    expect(
      validateFinancialAccount({
        ...account,
        openingBalance: {
          direction: "inflow",
          amount: { currency: "NGN", minorUnits: "-1" },
        },
      }).ok,
    ).toBe(false);
  });

  it("validates read-only account shares", () => {
    expect(validateAccountShare(share)).toEqual({ ok: true, value: share });
    expect(validateAccountShare({ ...share, access: "write" }).ok).toBe(false);
    expect(validateAccountShare({ ...share, sharedAt: "2025-01-01" }).ok).toBe(
      false,
    );
    expect(validateAccountShare({ ...share, revokedAt: "bad" }).ok).toBe(false);
  });

  it("validates categories and payees without fabricating fields", () => {
    expect(validateCategory(category)).toEqual({ ok: true, value: category });
    expect(validateCategory({ ...category, name: "" }).ok).toBe(false);
    expect(validateCategory({ ...category, createdAt: "bad" }).ok).toBe(false);
    expect(validateCategory({ ...category, aliases: ["", "x"] }).ok).toBe(false);

    const minimal: Category = {
      id: "category-2",
      ownerUserId: "user-1",
      name: "Transport",
    };
    expect(validateCategory(minimal)).toEqual({ ok: true, value: minimal });

    expect(validatePayee(payee)).toEqual({ ok: true, value: payee });
    expect(validatePayee({ ...payee, name: " " }).ok).toBe(false);
    expect(validatePayee({ ...payee, updatedAt: "bad" }).ok).toBe(false);
  });

  it("preserves legacy category provenance and raw records", () => {
    const raw = { id: "legacy-cat", name: "Food", color: "#fff", extra: 7 };
    const legacy: Category = {
      id: "category-legacy",
      ownerUserId: "user-1",
      name: "Food",
      provenance: {
        kind: "legacy-backup",
        sourceDocumentId: "doc-1",
        legacyCategoryId: "legacy-cat",
        rawRecord: raw,
      },
    };
    expect(validateCategory(legacy)).toEqual({ ok: true, value: legacy });
    expect(
      validateCategory({
        ...legacy,
        provenance: { ...legacy.provenance, rawRecord: null },
      } as unknown).ok,
    ).toBe(false);
  });
});
