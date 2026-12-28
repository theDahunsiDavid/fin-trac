// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface CapturedClient {
  url: string;
  key: string;
  options: unknown;
}

interface AuthResponse {
  data: { user: { id?: string } | null };
  error: unknown;
}

const mockState = vi.hoisted(() => ({
  created: [] as CapturedClient[],
  getUser: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (url: string, key: string, options: unknown) => {
    mockState.created.push({ url, key, options });
    return {
      auth: { getUser: mockState.getUser },
      from: mockState.from,
    };
  },
}));

import { authenticate, createCallerClient, extractBearerToken } from "./auth";

interface DeviceBuilder {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  is: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
}

let deviceBuilder: DeviceBuilder;
let getUserResult: AuthResponse;
let deviceResult: { data: { device_id: string } | null; error: unknown };

function setDeviceResult(data: { device_id: string } | null, error: unknown = null): void {
  deviceResult = { data, error };
  deviceBuilder = {
    select: vi.fn(() => deviceBuilder),
    eq: vi.fn(() => deviceBuilder),
    is: vi.fn(() => deviceBuilder),
    maybeSingle: vi.fn(async () => deviceResult),
  };
  mockState.from.mockImplementation(() => deviceBuilder as unknown as never);
}

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/test", { headers });
}

beforeEach(() => {
  mockState.created = [];
  mockState.getUser.mockReset();
  mockState.from.mockReset();
  process.env.SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "decoy-service-role-key";
  process.env.SUPABASE_SECRET_KEY = "decoy-secret-key";
  getUserResult = { data: { user: { id: "11111111-1111-1111-1111-111111111111" } }, error: null };
  mockState.getUser.mockImplementation(async () => getUserResult);
  setDeviceResult({ device_id: "dev-a" });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bearer token extraction", () => {
  it("accepts a Bearer token", () => {
    expect(extractBearerToken(request({ authorization: "Bearer abc.def.ghi" }))).toBe("abc.def.ghi");
  });

  it("rejects missing or malformed authorization headers", () => {
    for (const authorization of [undefined, "", "Basic abc", "Bearer", "Bearer a b"]) {
      const headers: Record<string, string> = {};
      if (authorization !== undefined) headers.authorization = authorization;
      expect(() => extractBearerToken(request(headers))).toThrow(
        expect.objectContaining({ status: 401, code: "unauthorized" }),
      );
    }
  });
});

describe("caller-bound Supabase client", () => {
  it("uses publishable key plus caller JWT and never a service/secret key", () => {
    createCallerClient("caller.jwt.token");
    expect(mockState.created).toHaveLength(1);
    const created = mockState.created[0];
    expect(created.url).toBe("http://127.0.0.1:54321");
    expect(created.key).toBe("test-publishable-key");
    expect(created.key).not.toContain("service");
    expect(created.key).not.toContain("secret");
    expect(JSON.stringify(created.options)).toContain("Bearer caller.jwt.token");
    expect(JSON.stringify(created.options)).toContain('"persistSession":false');
    expect(JSON.stringify(created.options)).toContain('"autoRefreshToken":false');
    expect(JSON.stringify(created.options)).not.toContain("decoy-service-role-key");
    expect(JSON.stringify(created.options)).not.toContain("decoy-secret-key");
  });

  it("fails safely when server environment is missing", () => {
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    expect(() => createCallerClient("caller.jwt.token")).toThrow(
      expect.objectContaining({ status: 500, code: "server-error" }),
    );
  });
});

describe("authenticate", () => {
  it("validates the JWT server-side with getUser(token)", async () => {
    const context = await authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "dev-a",
    }), { requireActiveDevice: false });
    expect(mockState.getUser).toHaveBeenCalledWith("caller.jwt.token");
    expect(context.user.id).toBe("11111111-1111-1111-1111-111111111111");
    expect(context.deviceId).toBeNull();
  });

  it("rejects missing JWT and getUser failures", async () => {
    await expect(authenticate(request())).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    getUserResult = { data: { user: null }, error: { message: "bad jwt" } };
    await expect(authenticate(request({
      authorization: "Bearer bad.token",
      "x-device-id": "dev-a",
    }))).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    getUserResult = { data: { user: {} }, error: null };
    await expect(authenticate(request({
      authorization: "Bearer bad.token",
      "x-device-id": "dev-a",
    }))).rejects.toMatchObject({ status: 401, code: "unauthorized" });
  });

  it("maps unexpected getUser failures to a safe server error", async () => {
    mockState.getUser.mockRejectedValue(new Error("network secret"));
    await expect(authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "dev-a",
    }))).rejects.toMatchObject({ status: 500, code: "server-error" });
  });

  it("requires an active caller-owned device header by default", async () => {
    await expect(authenticate(request({
      authorization: "Bearer caller.jwt.token",
    }))).rejects.toMatchObject({ status: 403, code: "inactive-device" });
    await expect(authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "",
    }))).rejects.toMatchObject({ status: 403, code: "inactive-device" });
    await expect(authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "d".repeat(129),
    }))).rejects.toMatchObject({ status: 403, code: "inactive-device" });
    expect(mockState.from).not.toHaveBeenCalled();
  });

  it("rejects missing or revoked device rows", async () => {
    setDeviceResult(null);
    await expect(authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "dev-a",
    }))).rejects.toMatchObject({ status: 403, code: "inactive-device" });
  });

  it("queries devices using the authenticated user id and active filter", async () => {
    setDeviceResult({ device_id: "dev-a" });
    const context = await authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "dev-a",
      "x-user-id": "22222222-2222-2222-2222-222222222222",
    }));
    expect(context.deviceId).toBe("dev-a");
    expect(context.user.id).toBe("11111111-1111-1111-1111-111111111111");
    expect(mockState.from).toHaveBeenCalledWith("devices");
    expect(deviceBuilder.select).toHaveBeenCalledWith("device_id");
    expect(deviceBuilder.eq).toHaveBeenCalledWith("device_id", "dev-a");
    expect(deviceBuilder.eq).toHaveBeenCalledWith("user_id", "11111111-1111-1111-1111-111111111111");
    expect(deviceBuilder.is).toHaveBeenCalledWith("revoked_at", null);
    expect(deviceBuilder.maybeSingle).toHaveBeenCalled();
  });

  it("maps device query failures without leaking database details", async () => {
    setDeviceResult(null, { code: "42501", message: "permission denied details" });
    await expect(authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "dev-a",
    }))).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });

  it("does not log secrets or request headers", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
    ];
    await authenticate(request({
      authorization: "Bearer caller.jwt.token",
      "x-device-id": "dev-a",
    }));
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
