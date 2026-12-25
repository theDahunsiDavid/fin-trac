export const MAX_BODY_BYTES = 256 * 1024;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers: Record<string, string> | undefined;

  constructor(status: number, code: string, headers?: Record<string, string>) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
  });
  if (extraHeaders) {
    for (const [name, value] of Object.entries(extraHeaders)) {
      headers.set(name, value);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function okJson(body: unknown, status = 200): Response {
  return jsonResponse(status, body);
}

export function errorResponse(
  status: number,
  code: string,
  extraHeaders?: Record<string, string>,
): Response {
  return jsonResponse(status, { error: { code } }, extraHeaders);
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return errorResponse(error.status, error.code, error.headers);
  }
  return errorResponse(500, "internal-error");
}

export function requireMethod(request: Request, allowedMethods: readonly string[]): void {
  const method = request.method.toUpperCase();
  if (!allowedMethods.includes(method)) {
    throw new ApiError(405, "method-not-allowed", { allow: allowedMethods.join(", ") });
  }
}

function isJsonContentType(header: string | null): boolean {
  if (!header) return false;
  const mediaType = header.split(";")[0]?.trim().toLowerCase();
  return mediaType === "application/json";
}

async function readBoundedBytes(request: Request, maxBytes: number): Promise<Uint8Array> {
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader !== null && /^[0-9]+$/.test(lengthHeader)) {
    if (Number(lengthHeader) > maxBytes) {
      throw new ApiError(413, "payload-too-large");
    }
  }

  if (request.body === null) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel failure; the request is already rejected
        }
        throw new ApiError(413, "payload-too-large");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "invalid-json");
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore lock release failure
    }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readJsonBody(request: Request): Promise<unknown> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    throw new ApiError(415, "unsupported-media-type");
  }
  const bytes = await readBoundedBytes(request, MAX_BODY_BYTES);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ApiError(400, "invalid-json");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(400, "invalid-json");
  }
}

export function mapDatabaseError(error: unknown): ApiError {
  const code =
    typeof error === "object" &&
    error !== null &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "";
  if (code === "22023" || code.startsWith("22")) return new ApiError(400, "invalid-input");
  if (code === "28000") return new ApiError(401, "unauthorized");
  if (code === "42501") return new ApiError(403, "forbidden");
  if (code === "P0002" || code === "PGRST116") return new ApiError(404, "not-found");
  if (code === "23505") return new ApiError(409, "conflict");
  return new ApiError(500, "internal-error");
}

export function throwIfDatabaseError(error: unknown): void {
  if (error) throw mapDatabaseError(error);
}
