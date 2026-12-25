import { describe, expect, it } from "vitest";
import {
  addMinorUnits,
  bigIntToMinorUnits,
  compareMinorUnits,
  convertMoney,
  CURRENCY_SPECS,
  directionToSigned,
  formatMinorUnits,
  formatSignedMinorUnits,
  getCurrencySpec,
  parseDecimalAmount,
  subtractMinorUnits,
  sumMinorUnits,
  validateCurrencyCode,
  validateExchangeRate,
  validateMinorUnits,
  validateMoney,
  validatePositiveMoney,
  validateSignedMinorUnits,
  type ExchangeRate,
  type Money,
} from "./money";

const validRate: ExchangeRate = {
  baseCurrency: "USD",
  quoteCurrency: "JPY",
  rate: "150.5",
  asOfDate: "2025-01-31",
  source: "test-fixture",
  fetchedAt: "2025-01-31T10:00:00Z",
};

describe("currency registry", () => {
  it("exposes the initial minor-digit table", () => {
    expect(CURRENCY_SPECS.map((spec) => [spec.code, spec.minorDigits])).toEqual([
      ["USD", 2],
      ["NGN", 2],
      ["EUR", 2],
      ["GBP", 2],
      ["JPY", 0],
      ["KWD", 3],
    ]);
    expect(getCurrencySpec("JPY")).toEqual({ code: "JPY", minorDigits: 0 });
    expect(getCurrencySpec("XYZ")).toBeUndefined();
  });

  it("rejects unsupported currencies", () => {
    const result = validateCurrencyCode("XYZ");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].code).toBe("unsupported-currency");
    expect(parseDecimalAmount("10.00", "XYZ").ok).toBe(false);
  });
});

describe("canonical minor-unit strings", () => {
  it("accepts unsigned canonical integers", () => {
    for (const value of ["0", "1", "1050", "9007199254740993"]) {
      expect(validateMinorUnits(value)).toEqual({ ok: true, value });
    }
  });

  it("rejects signs, leading zeros, decimals, and non-strings", () => {
    for (const value of ["-1", "+1", "-0", "01", "00", "1.0", "", 5, null]) {
      expect(validateMinorUnits(value).ok).toBe(false);
    }
  });

  it("accepts canonical signed integers and rejects -0", () => {
    for (const value of ["0", "150", "-150", "9007199254740993"]) {
      expect(validateSignedMinorUnits(value)).toEqual({ ok: true, value });
    }
    for (const value of ["-0", "+1", "01", "-01", "1.5", ""]) {
      expect(validateSignedMinorUnits(value).ok).toBe(false);
    }
  });

  it("builds canonical numeric equality via BigInt", () => {
    expect(addMinorUnits("10", "20")).toEqual({ ok: true, value: "30" });
    expect(
      addMinorUnits("9007199254740993", "1"),
    ).toEqual({ ok: true, value: "9007199254740994" });
    expect(subtractMinorUnits("30", "20")).toEqual({ ok: true, value: "10" });
    expect(subtractMinorUnits("10", "20").ok).toBe(false);
    expect(sumMinorUnits(["199", "1", "0"])).toEqual({ ok: true, value: "200" });
    expect(compareMinorUnits("10", "20")).toEqual({ ok: true, value: -1 });
    expect(compareMinorUnits("20", "20")).toEqual({ ok: true, value: 0 });
    expect(compareMinorUnits("30", "20")).toEqual({ ok: true, value: 1 });
    expect(bigIntToMinorUnits(10n ** 20n)).toEqual({
      ok: true,
      value: "100000000000000000000",
    });
  });

  it("maps direction to signed canonical strings", () => {
    expect(directionToSigned("inflow", "150")).toEqual({ ok: true, value: "150" });
    expect(directionToSigned("outflow", "150")).toEqual({ ok: true, value: "-150" });
    expect(directionToSigned("outflow", "0")).toEqual({ ok: true, value: "0" });
    expect(directionToSigned("sideways", "150").ok).toBe(false);
  });
});

describe("decimal parsing and formatting", () => {
  it("parses exact decimals with trailing-zero normalization", () => {
    expect(parseDecimalAmount("10.50", "USD")).toEqual({ ok: true, value: "1050" });
    expect(parseDecimalAmount("10.500", "USD")).toEqual({ ok: true, value: "1050" });
    expect(parseDecimalAmount("10", "USD")).toEqual({ ok: true, value: "1000" });
    expect(parseDecimalAmount("0.00", "USD")).toEqual({ ok: true, value: "0" });
    expect(parseDecimalAmount("100.0", "JPY")).toEqual({ ok: true, value: "100" });
    expect(parseDecimalAmount("1.250", "KWD")).toEqual({ ok: true, value: "1250" });
    expect(parseDecimalAmount("9007199254740993", "JPY")).toEqual({
      ok: true,
      value: "9007199254740993",
    });
  });

  it("rejects fractional precision beyond currency minor digits instead of rounding", () => {
    for (const [text, currency] of [
      ["10.005", "USD"],
      ["100.5", "JPY"],
      ["1.2345", "KWD"],
    ] as const) {
      const result = parseDecimalAmount(text, currency);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0].code).toBe("amount-precision");
    }
  });

  it("rejects malformed amount text", () => {
    for (const text of ["", " ", "-10.00", "+10.00", "10,00", "1e3", "1.", ".5", " 10.00", "10.00 ", "10.0 0", "N10"]) {
      const result = parseDecimalAmount(text, "USD");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0].code).toBe("invalid-amount");
    }
  });

  it("formats exact minor units without floats", () => {
    expect(formatMinorUnits("1050", "USD")).toEqual({ ok: true, value: "10.50" });
    expect(formatMinorUnits("100", "JPY")).toEqual({ ok: true, value: "100" });
    expect(formatMinorUnits("5", "USD")).toEqual({ ok: true, value: "0.05" });
    expect(formatMinorUnits("5", "KWD")).toEqual({ ok: true, value: "0.005" });
    expect(formatMinorUnits("0", "USD")).toEqual({ ok: true, value: "0.00" });
    expect(formatSignedMinorUnits("-150", "USD")).toEqual({
      ok: true,
      value: "-1.50",
    });
    expect(formatSignedMinorUnits("0", "USD")).toEqual({
      ok: true,
      value: "0.00",
    });
    expect(formatMinorUnits("-1", "USD").ok).toBe(false);
  });

  it("validates money and positive money separately", () => {
    expect(validateMoney({ currency: "USD", minorUnits: "0" })).toEqual({
      ok: true,
      value: { currency: "USD", minorUnits: "0" },
    });
    expect(validatePositiveMoney({ currency: "USD", minorUnits: "0" }).ok).toBe(
      false,
    );
    expect(validatePositiveMoney({ currency: "USD", minorUnits: "1" })).toEqual({
      ok: true,
      value: { currency: "USD", minorUnits: "1" },
    });
    expect(validateMoney({ currency: "USD", minorUnits: "-1" }).ok).toBe(false);
    expect(validateMoney({ currency: "XYZ", minorUnits: "1" }).ok).toBe(false);
  });
});

describe("exchange rates and conversion", () => {
  it("validates exchange rate provenance", () => {
    expect(validateExchangeRate(validRate)).toEqual({ ok: true, value: validRate });
    expect(
      validateExchangeRate({ ...validRate, baseCurrency: "USD", quoteCurrency: "USD" })
        .ok,
    ).toBe(false);
    expect(validateExchangeRate({ ...validRate, rate: "0" }).ok).toBe(false);
    expect(validateExchangeRate({ ...validRate, rate: "-1.5" }).ok).toBe(false);
    expect(validateExchangeRate({ ...validRate, rate: "1e3" }).ok).toBe(false);
    expect(validateExchangeRate({ ...validRate, source: "  " }).ok).toBe(false);
    expect(validateExchangeRate({ ...validRate, asOfDate: "2025-02-29" }).ok).toBe(
      false,
    );
    expect(validateExchangeRate({ ...validRate, fetchedAt: "2025-01-31T10:00:00" }).ok).toBe(
      false,
    );
    expect(validateExchangeRate({ ...validRate, baseCurrency: "XYZ" }).ok).toBe(
      false,
    );
  });

  it("converts USD 1.00 to JPY with explicit rounding modes", () => {
    const money: Money = { currency: "USD", minorUnits: "100" };
    const halfUp = convertMoney(money, validRate, "half-up");
    const halfEven = convertMoney(money, validRate, "half-even");
    const down = convertMoney(money, validRate, "down");
    expect(halfUp).toEqual({
      ok: true,
      value: {
        original: { currency: "USD", minorUnits: "100" },
        converted: { currency: "JPY", minorUnits: "151" },
      },
    });
    expect(halfEven.ok && halfEven.value.converted.minorUnits).toBe("150");
    expect(down.ok && down.value.converted.minorUnits).toBe("150");
  });

  it("converts exact amounts without rounding", () => {
    const money: Money = { currency: "USD", minorUnits: "1000" };
    const result = convertMoney(money, validRate, "down");
    expect(result).toEqual({
      ok: true,
      value: {
        original: { currency: "USD", minorUnits: "1000" },
        converted: { currency: "JPY", minorUnits: "1505" },
      },
    });
    expect(money).toEqual({ currency: "USD", minorUnits: "1000" });
  });

  it("honors half-even tie behavior", () => {
    const rate: ExchangeRate = {
      ...validRate,
      rate: "1.5",
      quoteCurrency: "EUR",
    };
    const oneCent: Money = { currency: "USD", minorUnits: "1" };
    const result = convertMoney(oneCent, rate, "half-even");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.converted.minorUnits).toBe("2");

    const twoCents: Money = { currency: "USD", minorUnits: "2" };
    const tieToEven = convertMoney(twoCents, rate, "half-even");
    expect(tieToEven.ok).toBe(true);
    if (tieToEven.ok) expect(tieToEven.value.converted.minorUnits).toBe("3");

    const evenTieRate: ExchangeRate = { ...validRate, rate: "2.5", quoteCurrency: "EUR" };
    const evenTie = convertMoney(oneCent, evenTieRate, "half-even");
    expect(evenTie.ok).toBe(true);
    if (evenTie.ok) expect(evenTie.value.converted.minorUnits).toBe("2");
  });

  it("rejects mismatched currency pairs and invalid rounding", () => {
    const ngn: Money = { currency: "NGN", minorUnits: "100" };
    const mismatch = convertMoney(ngn, validRate, "down");
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.issues[0].code).toBe("exchange-rate-mismatch");
    }
    expect(convertMoney({ currency: "USD", minorUnits: "100" }, validRate, "up").ok).toBe(
      false,
    );
    expect(
      convertMoney({ currency: "USD", minorUnits: "0" }, validRate, "down").ok,
    ).toBe(true);
  });
});
