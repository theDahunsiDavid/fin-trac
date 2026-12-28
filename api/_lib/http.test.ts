// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import healthHandler from "../health";
import {
  ApiError,
  MAX_BODY_BYTES,
  errorResponse,
  mapDatabaseError,
  readJsonBody,
  toErrorResponse,
} from "./http";

afterEach(() => {
  vi.restoreAllMocks();
});

function assertSafeErrorResponse(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toContain("application/json");
  return response.json().then((body) => {
    expect(body).toEqual({ error: { code } });
  });
}

describe("health endpoint", () => {
  it("returns ok without auth or environment values", async () => {
    const previousUrl = process.env.SUPABASE_URL;
    const previousKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    try {
      const response = await healthHandler(new Request("http://localhost/api/health"));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ ok: true });
    } finally {
      if (previousUrl !== undefined) process.env.SUPABASE_URL = previousUrl;
      if (previousKey !== undefined) process.env.SUPABASE_PUBLISHABLE_KEY = previousKey;
    }
  });

  it("rejects non-GET methods with a constant safe error", async () => {
    for (const method of ["POST", "PATCH", "DELETE", "PUT"]) {
      const response = await healthHandler(new Request("http://localhost/api/health", { method }));
      await assertSafeErrorResponse(response, 405, "method-not-allowed");
      expect(response.headers.get("allow")).toBe("GET");
    }
  });

  it("does not log requests or environment data", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
    ];
    await healthHandler(new Request("http://localhost/api/health"));
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("JSON body parsing boundary", () => {
  function jsonRequest(body: string | Uint8Array, contentType: string | null = "application/json") {
    const headers = new Headers();
    if (contentType !== null) headers.set("content-type", contentType);
    return new Request("http://localhost/api/test", {
      method: "POST",
      headers,
      body,
    });
  }

  it("parses valid JSON with charset parameter", async () => {
    const body = await readJsonBody(jsonRequest('{"a":1}', "application/json; charset=utf-8"));
    expect(body).toEqual({ a: 1 });
  });

  it("rejects missing or wrong content type with 415", async () => {
    for (const contentType of [null, "text/plain", "application/x-www-form-urlencoded"]) {
      await expect(readJsonBody(jsonRequest('{"a":1}', contentType))).rejects.toMatchObject({
        status: 415,
        code: "unsupported-media-type",
      });
    }
  });

  it("rejects malformed JSON and empty bodies with 400", async () => {
    await expect(readJsonBody(jsonRequest("{not json"))).rejects.toMatchObject({
      status: 400,
      code: "invalid-json",
    });
    await expect(readJsonBody(jsonRequest(""))).rejects.toMatchObject({
      status: 400,
      code: "invalid-json",
    });
    await expect(readJsonBody(jsonRequest(new Uint8Array([0xff])))).rejects.toMatchObject({
      status: 400,
      code: "invalid-json",
    });
  });

  it("caps request bodies at 256 KiB", async () => {
    const oversized = JSON.stringify({ payload: "x".repeat(MAX_BODY_BYTES) });
    await expect(readJsonBody(jsonRequest(oversized))).rejects.toMatchObject({
      status: 413,
      code: "payload-too-large",
    });
  });

  it("rejects oversized content-length before reading", async () => {
    const headers = new Headers({
      "content-type": "application/json",
      "content-length": String(MAX_BODY_BYTES + 1),
    });
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      headers,
      body: "{}",
    });
    await expect(readJsonBody(request)).rejects.toMatchObject({
      status: 413,
      code: "payload-too-large",
    });
  });
});

describe("safe error responses and database mapping", () => {
  it("returns only the constant error shape", async () => {
    const response = errorResponse(400, "invalid-input");
    await assertSafeErrorResponse(response, 400, "invalid-input");
  });

  it("never exposes unexpected error messages or secrets", async () => {
    const response = toErrorResponse(new Error("password=secret jwt=abc.def.ghi"));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: { code: "internal-error" } });
    expect(text).not.toContain("secret");
    expect(text).not.toContain("jwt");
  });

  it("maps known SQLSTATE codes to generic HTTP errors", () => {
    expect(mapDatabaseError({ code: "22023" }).status).toBe(400);
    expect(mapDatabaseError({ code: "22P02" }).status).toBe(400);
    expect(mapDatabaseError({ code: "28000" })).toMatchObject({ status: 401, code: "unauthorized" });
    expect(mapDatabaseError({ code: "42501" })).toMatchObject({ status: 403, code: "forbidden" });
    expect(mapDatabaseError({ code: "P0002" })).toMatchObject({ status: 404, code: "not-found" });
    expect(mapDatabaseError({ code: "23505" })).toMatchObject({ status: 409, code: "conflict" });
    expect(mapDatabaseError({ code: "XX000", message: "secret detail" })).toMatchObject({
      status: 500,
      code: "internal-error",
    });
    expect(mapDatabaseError(null)).toMatchObject({ status: 500, code: "internal-error" });
  });

  it("serializes ApiError headers", () => {
    const response = toErrorResponse(new ApiError(405, "method-not-allowed", { allow: "GET" }));
    expect(response.headers.get("allow")).toBe("GET");
  });
});
