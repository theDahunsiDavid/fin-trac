import { describe, expect, it } from "vitest";
import { fail, makeIssue, ok, sortIssues } from "./result";

describe("domain result", () => {
  it("wraps successful values", () => {
    expect(ok(42)).toEqual({ ok: true, value: 42 });
  });

  it("sorts issues deterministically by path, code, message", () => {
    const issues = [
      makeIssue("b-code", "zeta", "b"),
      makeIssue("a-code", "beta", "a"),
      makeIssue("a-code", "alpha", "a"),
      makeIssue("z-code", "no-path"),
      makeIssue("a-code", "no-path"),
    ];
    expect(sortIssues(issues)).toEqual([
      makeIssue("a-code", "no-path"),
      makeIssue("z-code", "no-path"),
      makeIssue("a-code", "alpha", "a"),
      makeIssue("a-code", "beta", "a"),
      makeIssue("b-code", "zeta", "b"),
    ]);
  });

  it("does not mutate the input when sorting issues", () => {
    const issues = [makeIssue("b", "second", "b"), makeIssue("a", "first", "a")];
    const snapshot = [...issues];
    fail(issues);
    expect(issues).toEqual(snapshot);
  });

  it("fails with deterministic issue ordering", () => {
    const result = fail([makeIssue("b", "second", "b"), makeIssue("a", "first", "a")]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.code)).toEqual(["a", "b"]);
    }
  });
});
