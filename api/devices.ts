import { authenticate, requireActiveDeviceId } from "./_lib/auth.js";
import { validateDeviceDeleteQuery, validateDeviceRegisterBody } from "./_lib/contracts.js";
import {
  okJson,
  readJsonBody,
  requireMethod,
  throwIfDatabaseError,
  toErrorResponse,
} from "./_lib/http.js";

interface RevokeRpcResult {
  deviceId?: string;
  revokedAt?: string | null;
}

export default async function handler(request: Request): Promise<Response> {
  try {
    requireMethod(request, ["POST", "DELETE"]);
    const method = request.method.toUpperCase();

    if (method === "POST") {
      const context = await authenticate(request, { requireActiveDevice: false });
      const body = validateDeviceRegisterBody(await readJsonBody(request));
      const { error } = await context.supabase.rpc("register_device", {
        p_device_id: body.deviceId,
      });
      throwIfDatabaseError(error);
      return okJson({ deviceId: body.deviceId }, 201);
    }

    const context = await authenticate(request);
    const { deviceId } = validateDeviceDeleteQuery(request);
    const { data, error } = await context.supabase.rpc("revoke_device", {
      p_acting_device_id: requireActiveDeviceId(context),
      p_device_id: deviceId,
    });
    throwIfDatabaseError(error);
    const result = (data ?? {}) as RevokeRpcResult;
    return okJson({
      deviceId: result.deviceId ?? deviceId,
      revokedAt: result.revokedAt ?? null,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
