/**
 * Best-effort browser persistent storage request.
 *
 * Feature-detects `navigator.storage.persist` and never throws or rejects:
 * unsupported environments and browser errors resolve to an outcome instead.
 */
export type PersistentStorageOutcome =
  | "unsupported"
  | "granted"
  | "denied"
  | "error";

export async function requestPersistentStorage(): Promise<PersistentStorageOutcome> {
  try {
    const storage =
      typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (!storage || typeof storage.persist !== "function") {
      return "unsupported";
    }
    const granted = await storage.persist();
    return granted ? "granted" : "denied";
  } catch {
    return "error";
  }
}
