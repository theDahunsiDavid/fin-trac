import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isValidId } from "../../src/domain/keyMaterial.js";
import { ApiError, mapDatabaseError } from "./http.js";

export interface AuthenticatedUser {
  id: string;
}

export interface ApiContext {
  user: AuthenticatedUser;
  supabase: SupabaseClient;
  deviceId: string | null;
}

export interface AuthenticateOptions {
  requireActiveDevice?: boolean;
}

function getServerSupabaseConfig(): { url: string; publishableKey: string } {
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (typeof url !== "string" || url.length === 0 || typeof publishableKey !== "string" || publishableKey.length === 0) {
    throw new ApiError(500, "server-error");
  }
  return { url, publishableKey };
}

export function extractBearerToken(request: Request): string {
  const header = request.headers.get("authorization");
  if (!header) throw new ApiError(401, "unauthorized");
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  if (!match || match[1].length === 0 || match[1].length > 8192) {
    throw new ApiError(401, "unauthorized");
  }
  return match[1];
}

export function createCallerClient(jwt: string): SupabaseClient {
  const { url, publishableKey } = getServerSupabaseConfig();
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    },
  });
}

export async function authenticate(
  request: Request,
  options: AuthenticateOptions = {},
): Promise<ApiContext> {
  const requireActiveDevice = options.requireActiveDevice ?? true;
  const token = extractBearerToken(request);
  const supabase = createCallerClient(token);

  let user: AuthenticatedUser;
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user || typeof data.user.id !== "string") {
      throw new ApiError(401, "unauthorized");
    }
    user = { id: data.user.id };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(500, "server-error");
  }

  let deviceId: string | null = null;
  if (requireActiveDevice) {
    const candidate = request.headers.get("x-device-id");
    if (!isValidId(candidate)) {
      throw new ApiError(403, "inactive-device");
    }
    const { data: device, error: deviceError } = await supabase
      .from("devices")
      .select("device_id")
      .eq("device_id", candidate)
      .eq("user_id", user.id)
      .is("revoked_at", null)
      .maybeSingle();
    if (deviceError) throw mapDatabaseError(deviceError);
    if (!device) throw new ApiError(403, "inactive-device");
    deviceId = candidate;
  }

  return { user, supabase, deviceId };
}

export function requireActiveDeviceId(context: ApiContext): string {
  if (context.deviceId === null) throw new ApiError(403, "inactive-device");
  return context.deviceId;
}
