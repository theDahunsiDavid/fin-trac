import { describe, expect, it } from "vitest";
import {
  compareIsoDates,
  datesWithinMonth,
  daysBetweenDates,
  monthRange,
  parseIsoDate,
  parseIsoMonth,
  parseIsoTimestamp,
} from "./dates";

describe("ISO dates", () => {
  it("parses valid calendar dates", () => {
    expect(parseIsoDate("2024-02-29")).toEqual({ ok: true, value: "2024-02-29" });
    expect(parseIsoDate("2025-12-31")).toEqual({ ok: true, value: "2025-12-31" });
  });

  it("rejects malformed dates, leap-day errors, day 0, and month 13", () => {
    for (const value of [
      "2025-02-29",
      "2024-02-30",
      "2025-00-10",
      "2025-13-10",
      "2025-01-00",
      "2025-1-1",
      "2025-01-01T00:00:00Z",
      " 2025-01-01",
      "",
    ]) {
      const result = parseIsoDate(value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0].code).toBe("invalid-date");
    }
  });

  it("validates timestamps with explicit offsets and preserves the string", () => {
    for (const value of [
      "2025-01-31T23:59:59Z",
      "2024-02-29T12:30:45.123+05:30",
      "2025-06-01T00:00:00-08:00",
    ]) {
      expect(parseIsoTimestamp(value)).toEqual({ ok: true, value });
    }
  });

  it("rejects malformed timestamps", () => {
    for (const value of [
      "2025-01-31T23:59:59",
      "2025-01-31T23:59Z",
      "2025-01-31T24:00:00Z",
      "2025-01-31T12:60:00Z",
      "2025-01-31T12:00:60Z",
      "2025-02-29T12:00:00Z",
      "2025-01-31T12:00:00+24:00",
      "2025-01-31T12:00:00+05:60",
      "2025-01-31 12:00:00Z",
    ]) {
      const result = parseIsoTimestamp(value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0].code).toBe("invalid-timestamp");
    }
  });

  it("parses months", () => {
    expect(parseIsoMonth("2025-12")).toEqual({ ok: true, value: "2025-12" });
    expect(parseIsoMonth("2025-00").ok).toBe(false);
    expect(parseIsoMonth("2025-13").ok).toBe(false);
    expect(parseIsoMonth("2025-1").ok).toBe(false);
  });
});

describe("month ranges and date helpers", () => {
  it("computes inclusive start and exclusive next-month end", () => {
    expect(monthRange("2024-02")).toEqual({
      ok: true,
      value: { start: "2024-02-01", endExclusive: "2024-03-01" },
    });
    expect(monthRange("2025-12")).toEqual({
      ok: true,
      value: { start: "2025-12-01", endExclusive: "2026-01-01" },
    });
  });

  it("filters dates within a month and rejects invalid dates", () => {
    const result = datesWithinMonth(
      ["2024-03-01", "2024-02-29", "2024-02-01", "2024-02-15"],
      "2024-02",
    );
    expect(result).toEqual({
      ok: true,
      value: ["2024-02-01", "2024-02-15", "2024-02-29"],
    });
    expect(datesWithinMonth(["2025-02-29"], "2025-02").ok).toBe(false);
    expect(datesWithinMonth([], "2025-13").ok).toBe(false);
  });

  it("computes days between dates across leap years and year boundaries", () => {
    expect(daysBetweenDates("2024-02-28", "2024-03-01")).toEqual({
      ok: true,
      value: 2,
    });
    expect(daysBetweenDates("2024-12-31", "2025-01-01")).toEqual({
      ok: true,
      value: 1,
    });
    expect(daysBetweenDates("2025-01-02", "2025-01-01")).toEqual({
      ok: true,
      value: -1,
    });
    expect(daysBetweenDates("2025-02-29", "2025-03-01").ok).toBe(false);
  });

  it("compares dates lexicographically for canonical ISO dates", () => {
    expect(compareIsoDates("2025-01-01", "2025-01-01")).toBe(0);
    expect(compareIsoDates("2025-01-01", "2025-01-02")).toBe(-1);
    expect(compareIsoDates("2025-02-01", "2025-01-31")).toBe(1);
  });
});

describe("date range boundary hardening", () => {
  it("rejects month ranges beyond the supported ISO year 9999", () => {
    const overflow = monthRange("9999-12");
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) {
      expect(overflow.issues[0].code).toBe("date-overflow");
    }
    expect(datesWithinMonth(["9999-12-31"], "9999-12").ok).toBe(false);
    expect(monthRange("9999-11")).toEqual({
      ok: true,
      value: { start: "9999-11-01", endExclusive: "9999-12-01" },
    });
  });
});
