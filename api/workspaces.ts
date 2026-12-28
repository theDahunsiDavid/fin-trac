import { authenticate, requireActiveDeviceId } from "./_lib/auth.js";
import { validateWorkspaceCreateBody } from "./_lib/contracts.js";
import {
  okJson,
  readJsonBody,
  requireMethod,
  throwIfDatabaseError,
  toErrorResponse,
} from "./_lib/http.js";

interface WorkspaceRpcResult {
  workspaceId?: string;
  accountId?: string | null;
}

export default async function handler(request: Request): Promise<Response> {
  try {
    requireMethod(request, ["POST"]);
    const context = await authenticate(request);
    const body = validateWorkspaceCreateBody(await readJsonBody(request));
    const { data, error } = await context.supabase.rpc("bootstrap_workspace", {
      p_workspace_id: body.workspaceId,
      p_account_id: body.accountId,
      p_workspace_key: body.workspaceKey,
      p_account_key: body.accountKey,
      p_device_id: requireActiveDeviceId(context),
    });
    throwIfDatabaseError(error);
    const result = (data ?? {}) as WorkspaceRpcResult;
    return okJson(
      {
        workspaceId: result.workspaceId ?? body.workspaceId,
        accountId: result.accountId ?? null,
      },
      201,
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
