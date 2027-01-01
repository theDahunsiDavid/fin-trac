// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { getHostedDevConfig } from "./helpers";

const ENV_KEYS = [
  "ITEM4_HOSTED_DEV",
  "ITEM4_HOSTED_PROJECT_REF",
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "ITEM4_HOSTED_EMAIL",
  "ITEM4_HOSTED_PASSWORD",
  "ITEM4_HOSTED_EMAIL_2",
  "ITEM4_HOSTED_PASSWORD_2",
] as const;

const originalEnv = Object.fromEntries(
  ENV_KEYS.map((key) => [key, process.env[key]]),
) as Record<(typeof ENV_KEYS)[number], string | undefined>;

function restoreEnv(): void {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function setValidHostedEnv(overrides: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}): void {
  const values: Record<(typeof ENV_KEYS)[number], string> = {
    ITEM4_HOSTED_DEV: "1",
    ITEM4_HOSTED_PROJECT_REF: "abcdefghijklmnopqrst",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test-key",
    ITEM4_HOSTED_EMAIL: "item4-synthetic@example.test",
    ITEM4_HOSTED_PASSWORD: "synthetic-password",
    ITEM4_HOSTED_EMAIL_2: "item4-synthetic-2@example.test",
    ITEM4_HOSTED_PASSWORD_2: "synthetic-password-2",
    ...overrides,
  };
  for (const key of ENV_KEYS) process.env[key] = values[key];
}

afterEach(() => {
  restoreEnv();
});

describe("hosted-dev smoke config guards", () => {
  it("accepts a valid hosted-dev configuration", () => {
    setValidHostedEnv();
    expect(getHostedDevConfig()).toEqual({
      projectRef: "abcdefghijklmnopqrst",
      url: "https://abcdefghijklmnopqrst.supabase.co",
      publishableKey: "sb_publishable_test-key",
      email: "item4-synthetic@example.test",
      password: "synthetic-password",
      email2: "item4-synthetic-2@example.test",
      password2: "synthetic-password-2",
    });
  });

  it("requires the explicit hosted-dev flag and matching project host", () => {
    setValidHostedEnv();
    delete process.env.ITEM4_HOSTED_DEV;
    expect(() => getHostedDevConfig()).toThrow(/ITEM4_HOSTED_DEV/);

    setValidHostedEnv({ ITEM4_HOSTED_DEV: "0" });
    expect(() => getHostedDevConfig()).toThrow(/ITEM4_HOSTED_DEV/);

    setValidHostedEnv({ ITEM4_HOSTED_PROJECT_REF: "" });
    expect(() => getHostedDevConfig()).toThrow(/ITEM4_HOSTED_PROJECT_REF/);

    setValidHostedEnv({ SUPABASE_URL: "http://abcdefghijklmnopqrst.supabase.co" });
    expect(() => getHostedDevConfig()).toThrow(/HTTPS/);

    setValidHostedEnv({ SUPABASE_URL: "https://127.0.0.1:54321" });
    expect(() => getHostedDevConfig()).toThrow(/match https:\/\/<ITEM4_HOSTED_PROJECT_REF>\.supabase\.co/);

    setValidHostedEnv({ SUPABASE_URL: "https://otherprojectref1234.supabase.co" });
    expect(() => getHostedDevConfig()).toThrow(/match https:\/\/<ITEM4_HOSTED_PROJECT_REF>\.supabase\.co/);
  });

  it("rejects secret/service keys and requires synthetic credentials", () => {
    setValidHostedEnv({ SUPABASE_PUBLISHABLE_KEY: "sb_secret_do-not-use" });
    expect(() => getHostedDevConfig()).toThrow(/publishable/);

    setValidHostedEnv({ SUPABASE_PUBLISHABLE_KEY: "legacy-anon-key" });
    expect(() => getHostedDevConfig()).toThrow(/publishable/);

    setValidHostedEnv();
    delete process.env.ITEM4_HOSTED_EMAIL;
    expect(() => getHostedDevConfig()).toThrow(/ITEM4_HOSTED_EMAIL/);

    setValidHostedEnv();
    delete process.env.ITEM4_HOSTED_PASSWORD;
    expect(() => getHostedDevConfig()).toThrow(/ITEM4_HOSTED_PASSWORD/);

    setValidHostedEnv();
    delete process.env.ITEM4_HOSTED_EMAIL_2;
    expect(() => getHostedDevConfig()).toThrow(/ITEM4_HOSTED_EMAIL_2/);

    setValidHostedEnv();
    delete process.env.ITEM4_HOSTED_PASSWORD_2;
    expect(() => getHostedDevConfig()).toThrow(/ITEM4_HOSTED_PASSWORD_2/);
  });
});
