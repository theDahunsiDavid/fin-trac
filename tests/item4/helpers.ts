import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const ITEM4_ENABLED = process.env.ITEM4_LOCAL_SUPABASE === "1";
export const ITEM4_HOSTED_DEV_ENABLED = process.env.ITEM4_HOSTED_DEV === "1";

export interface LocalConfig {
  url: string;
  publishableKey: string;
}

export interface HostedDevConfig extends LocalConfig {
  projectRef: string;
  email: string;
  password: string;
  email2: string;
  password2: string;
}

export interface SyntheticUser {
  userId: string;
  email: string;
  password: string;
  accessToken: string;
}

export interface HandlerResult {
  status: number;
  headers: Headers;
  body: unknown;
  text: string;
}

export function getLocalConfig(): LocalConfig {
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error(
      "Item 4 integration tests require SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY exported from local Supabase status.",
    );
  }
  const parsed = new URL(url);
  if (
    (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") ||
    parsed.port !== "54321"
  ) {
    throw new Error("Item 4 integration tests are local-only (http://127.0.0.1:54321); refusing non-local Supabase URL.");
  }
  if (publishableKey.includes("secret") || publishableKey.includes("service_role")) {
    throw new Error("Item 4 integration tests require a publishable key only.");
  }
  return { url, publishableKey };
}

export function getHostedDevConfig(): HostedDevConfig {
  if (process.env.ITEM4_HOSTED_DEV !== "1") {
    throw new Error("Hosted-dev smoke tests require ITEM4_HOSTED_DEV=1.");
  }
  const projectRef = process.env.ITEM4_HOSTED_PROJECT_REF;
  if (!projectRef || !/^[a-z0-9]{10,40}$/.test(projectRef)) {
    throw new Error(
      "Set ITEM4_HOSTED_PROJECT_REF to the hosted development project ref (do not use production).",
    );
  }
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error("Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for hosted development.");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Hosted-dev smoke requires an HTTPS Supabase URL.");
  }
  if (parsed.hostname !== `${projectRef}.supabase.co`) {
    throw new Error(
      "SUPABASE_URL must match https://<ITEM4_HOSTED_PROJECT_REF>.supabase.co; refusing other hosts.",
    );
  }
  if (!publishableKey.startsWith("sb_publishable_") || publishableKey.includes("secret") || publishableKey.includes("service_role")) {
    throw new Error("Hosted-dev smoke requires a publishable key only (sb_publishable_...).");
  }
  const email = process.env.ITEM4_HOSTED_EMAIL;
  const password = process.env.ITEM4_HOSTED_PASSWORD;
  const email2 = process.env.ITEM4_HOSTED_EMAIL_2;
  const password2 = process.env.ITEM4_HOSTED_PASSWORD_2;
  if (!email || !password || !email2 || !password2) {
    throw new Error(
      "Set ITEM4_HOSTED_EMAIL, ITEM4_HOSTED_PASSWORD, ITEM4_HOSTED_EMAIL_2, and ITEM4_HOSTED_PASSWORD_2 for two confirmed synthetic hosted-dev users.",
    );
  }
  return {
    url: parsed.origin,
    publishableKey,
    projectRef,
    email,
    password,
    email2,
    password2,
  };
}

export function configureHostedApiEnvironment(config: HostedDevConfig): void {
  process.env.SUPABASE_URL = config.url;
  process.env.SUPABASE_PUBLISHABLE_KEY = config.publishableKey;
  // Decoys: API code must never consult these.
  process.env.SUPABASE_SERVICE_ROLE_KEY = "decoy-service-role-key-not-used";
  process.env.SUPABASE_SECRET_KEY = "decoy-secret-key-not-used";
}

export function configureApiEnvironment(): LocalConfig {
  const config = getLocalConfig();
  process.env.SUPABASE_URL = config.url;
  process.env.SUPABASE_PUBLISHABLE_KEY = config.publishableKey;
  // Decoys: API code must never consult these.
  process.env.SUPABASE_SERVICE_ROLE_KEY = "decoy-service-role-key-not-used";
  process.env.SUPABASE_SECRET_KEY = "decoy-secret-key-not-used";
  return config;
}

export function createPublishableClient(config: LocalConfig): SupabaseClient {
  return createClient(config.url, config.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function createUserClient(config: LocalConfig, accessToken: string): SupabaseClient {
  return createClient(config.url, config.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
}

export async function signUpSyntheticUser(
  config: LocalConfig,
  label: string,
): Promise<SyntheticUser> {
  const client = createPublishableClient(config);
  const email = `item4-${label}-${randomUUID()}@example.test`;
  const password = `Synthetic-${randomUUID()}-Aa1!`;
  const signUp = await client.auth.signUp({ email, password });
  if (signUp.error) throw new Error(`synthetic signUp failed: ${signUp.error.message}`);
  let session = signUp.data.session;
  if (!session) {
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(`synthetic signIn failed: ${signIn.error.message}`);
    session = signIn.data.session;
  }
  if (!session) throw new Error("synthetic signUp produced no session");
  return {
    userId: session.user.id,
    email,
    password,
    accessToken: session.access_token,
  };
}

export async function signInSyntheticUser(
  config: LocalConfig,
  email: string,
  password: string,
): Promise<string> {
  const client = createPublishableClient(config);
  const result = await client.auth.signInWithPassword({ email, password });
  if (result.error || !result.data.session) {
    throw new Error("synthetic signIn failed");
  }
  return result.data.session.access_token;
}

export interface HandlerCallOptions {
  method?: string;
  path: string;
  token?: string;
  deviceId?: string;
  body?: unknown;
  rawBody?: string | Uint8Array;
  contentType?: string | null;
}

export async function callHandler(
  handler: (request: Request) => Promise<Response>,
  options: HandlerCallOptions,
): Promise<HandlerResult> {
  const headers = new Headers();
  if (options.token !== undefined) headers.set("authorization", `Bearer ${options.token}`);
  if (options.deviceId !== undefined) headers.set("x-device-id", options.deviceId);
  let body: string | Uint8Array | undefined;
  if (options.rawBody !== undefined) {
    body = options.rawBody;
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
  }
  if (body !== undefined) {
    const contentType =
      options.contentType === undefined ? "application/json" : options.contentType;
    if (contentType !== null) headers.set("content-type", contentType);
  } else if (options.contentType !== undefined && options.contentType !== null) {
    headers.set("content-type", options.contentType);
  }
  const request = new Request(`http://localhost${options.path}`, {
    method: options.method ?? "GET",
    headers,
    body,
  });
  const response = await handler(request);
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    parsed = null;
  }
  return { status: response.status, headers: response.headers, body: parsed, text };
}

export function psqlLocal(sql: string): string {
  const output = execFileSync(
    "psql",
    [
      "-h",
      "127.0.0.1",
      "-p",
      "54322",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-t",
      "-A",
      "-c",
      sql,
    ],
    {
      env: { ...process.env, PGPASSWORD: "postgres", PGCONNECT_TIMEOUT: "5" },
      encoding: "utf8",
    },
  );
  return output.trim();
}

export function runSupabaseCli(args: string[]): string {
  return execFileSync("npx", ["supabase", ...args], {
    cwd: process.cwd(),
    env: process.env,
    encoding: "utf8",
    timeout: 180000,
  });
}
