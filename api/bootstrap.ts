import { authenticate, requireActiveDeviceId } from "./_lib/auth.js";
import {
  ApiError,
  okJson,
  requireMethod,
  throwIfDatabaseError,
  toErrorResponse,
} from "./_lib/http.js";

export default async function handler(request: Request): Promise<Response> {
  try {
    requireMethod(request, ["GET"]);
    const context = await authenticate(request);
    const deviceId = requireActiveDeviceId(context);
    const userId = context.user.id;

    const workspacesResult = await context.supabase
      .from("workspaces")
      .select("id, created_at")
      .order("id");
    throwIfDatabaseError(workspacesResult.error);

    const membershipsResult = await context.supabase
      .from("workspace_memberships")
      .select("workspace_id, role, status, created_at, revoked_at")
      .order("workspace_id");
    throwIfDatabaseError(membershipsResult.error);

    const accountsResult = await context.supabase
      .from("financial_accounts")
      .select("id, owner_user_id, status, created_at")
      .order("id");
    throwIfDatabaseError(accountsResult.error);

    const dataKeysResult = await context.supabase
      .from("data_keys")
      .select("id, scope, workspace_id, account_id, key_version, status, created_at")
      .order("id");
    throwIfDatabaseError(dataKeysResult.error);

    const wrapsResult = await context.supabase
      .from("wrapped_data_keys")
      .select("data_key_id, recipient_user_id, wrap, created_at")
      .eq("recipient_user_id", userId)
      .order("data_key_id");
    throwIfDatabaseError(wrapsResult.error);

    const deviceResult = await context.supabase
      .from("devices")
      .select("device_id, created_at, last_seen_at")
      .eq("device_id", deviceId)
      .eq("user_id", userId)
      .is("revoked_at", null)
      .maybeSingle();
    throwIfDatabaseError(deviceResult.error);
    if (!deviceResult.data) throw new ApiError(403, "inactive-device");

    return okJson({
      workspaces: (workspacesResult.data ?? []).map((row) => ({
        workspaceId: row.id,
        createdAt: row.created_at,
      })),
      memberships: (membershipsResult.data ?? []).map((row) => ({
        workspaceId: row.workspace_id,
        role: row.role,
        status: row.status,
        createdAt: row.created_at,
        revokedAt: row.revoked_at,
      })),
      accounts: (accountsResult.data ?? []).map((row) => ({
        accountId: row.id,
        status: row.status,
        owned: row.owner_user_id === userId,
        createdAt: row.created_at,
      })),
      dataKeys: (dataKeysResult.data ?? []).map((row) => ({
        dataKeyId: row.id,
        scope: row.scope,
        workspaceId: row.workspace_id,
        accountId: row.account_id,
        keyVersion: row.key_version,
        status: row.status,
        createdAt: row.created_at,
      })),
      wrappedDataKeys: (wrapsResult.data ?? []).map((row) => ({
        dataKeyId: row.data_key_id,
        recipientUserId: row.recipient_user_id,
        wrap: row.wrap,
        createdAt: row.created_at,
      })),
      device: {
        deviceId: deviceResult.data.device_id,
        createdAt: deviceResult.data.created_at,
        lastSeenAt: deviceResult.data.last_seen_at,
      },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
