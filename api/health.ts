import { okJson, requireMethod, toErrorResponse } from "./_lib/http.js";

export default async function handler(request: Request): Promise<Response> {
  try {
    requireMethod(request, ["GET"]);
    return okJson({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
