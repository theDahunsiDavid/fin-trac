import { authenticate, requireActiveDeviceId } from "./_lib/auth.js";
import {
  validateIdentityCreateBody,
  validateIdentityRewrapBody,
} from "./_lib/contracts.js";
import {
  ApiError,
  okJson,
  readJsonBody,
  requireMethod,
  throwIfDatabaseError,
  toErrorResponse,
} from "./_lib/http.js";

interface IdentityKeyRow {
  identity_public_key: string;
  key_version: number;
  revision: number | string;
  password_wrap: unknown;
  recovery_wrap: unknown;
}

interface RewrapRpcResult {
  keyVersion?: number;
  revision?: number;
}

export default async function handler(request: Request): Promise<Response> {
  try {
    requireMethod(request, ["GET", "POST", "PATCH"]);
    const method = request.method.toUpperCase();

    if (method === "GET") {
      const context = await authenticate(request);
      const { data, error } = await context.supabase
        .from("user_identity_keys")
        .select("identity_public_key, key_version, revision, password_wrap, recovery_wrap")
        .eq("user_id", context.user.id)
        .maybeSingle();
      throwIfDatabaseError(error);
      if (!data) throw new ApiError(404, "not-found");
      const row = data as IdentityKeyRow;
      return okJson({
        identityPublicKey: row.identity_public_key,
        keyVersion: row.key_version,
        revision: Number(row.revision),
        passwordWrap: row.password_wrap,
        recoveryWrap: row.recovery_wrap,
      });
    }

    if (method === "POST") {
      const context = await authenticate(request, { requireActiveDevice: false });
      const body = validateIdentityCreateBody(await readJsonBody(request));
      const { error } = await context.supabase.rpc("bootstrap_identity", {
        p_identity_public_key: body.identityPublicKey,
        p_key_version: body.keyVersion,
        p_password_wrap: body.passwordWrap,
        p_recovery_wrap: body.recoveryWrap,
        p_device_id: body.deviceId,
      });
      throwIfDatabaseError(error);
      return okJson(
        {
          identityPublicKey: body.identityPublicKey,
          keyVersion: body.keyVersion,
          revision: 1,
        },
        201,
      );
    }

    const context = await authenticate(request);
    const body = validateIdentityRewrapBody(await readJsonBody(request));
    const { data, error } = await context.supabase.rpc("rewrap_identity_password", {
      p_expected_revision: body.expectedRevision,
      p_password_wrap: body.passwordWrap,
      p_device_id: requireActiveDeviceId(context),
    });
    throwIfDatabaseError(error);
    const result = (data ?? {}) as RewrapRpcResult;
    return okJson({
      keyVersion: Number(result.keyVersion),
      revision: Number(result.revision),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
