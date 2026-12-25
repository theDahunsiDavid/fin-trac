import { describe, expect, it } from "vitest";
import { isNonEmptyId, validateId } from "./ids";

describe("domain ids", () => {
  it("accepts non-empty identifiers", () => {
    expect(validateId("user-1")).toEqual({ ok: true, value: "user-1" });
    expect(isNonEmptyId("x")).toBe(true);
  });

  it("rejects empty, whitespace-only, and non-string identifiers", () => {
    for (const value of ["", "   ", null, undefined, 5, {}]) {
      const result = validateId(value);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues[0].code).toBe("invalid-id");
        expect(result.issues[0].path).toBe("id");
      }
    }
  });

  it("records the requested path", () => {
    const result = validateId("", "ownerUserId");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].path).toBe("ownerUserId");
  });
});
