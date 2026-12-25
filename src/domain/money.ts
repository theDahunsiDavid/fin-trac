export type CurrencyCode = string;
export type MinorUnits = string;
export type SignedMinorUnits = string;
export type Direction = "inflow" | "outflow";
export type RoundingMode = "half-up" | "half-even" | "down";

export interface Money {
  readonly currency: CurrencyCode;
  readonly minorUnits: MinorUnits;
}

export interface CurrencySpec {
  readonly code: CurrencyCode;
  readonly minorDigits: number;
}

export const CURRENCY_SPECS: readonly CurrencySpec[] = [
  { code: "USD", minorDigits: 2 },
  { code: "NGN", minorDigits: 2 },
  { code: "EUR", minorDigits: 2 },
  { code: "GBP", minorDigits: 2 },
  { code: "JPY", minorDigits: 0 },
  { code: "KWD", minorDigits: 3 },
];

interface Issue {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly Issue[] };

function invalid<T>(code: string, message: string, path?: string): Result<T> {
  return {
    ok: false,
    issues: [path === undefined ? { code, message } : { code, message, path }],
  };
}

function failAll<T>(issues: readonly Issue[]): Result<T> {
  const sorted = [...issues].sort((a, b) => {
    const pathA = a.path ?? "";
    const pathB = b.path ?? "";
    if (pathA !== pathB) return pathA < pathB ? -1 : 1;
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    if (a.message !== b.message) return a.message < b.message ? -1 : 1;
    return 0;
  });
  return { ok: false, issues: sorted };
}

export function getCurrencySpec(
  code: unknown,
): CurrencySpec | undefined {
  if (typeof code !== "string") return undefined;
  return CURRENCY_SPECS.find((spec) => spec.code === code);
}

export function validateCurrencyCode(
  code: unknown,
  path = "currency",
): Result<CurrencySpec> {
  if (typeof code !== "string") {
    return invalid(
      "unsupported-currency",
      "Currency must be a supported ISO currency code.",
      path,
    );
  }
  const spec = getCurrencySpec(code);
  if (!spec) {
    return invalid(
      "unsupported-currency",
      `Currency "${code}" is not supported.`,
      path,
    );
  }
  return { ok: true, value: spec };
}

export function validateMinorUnits(
  value: unknown,
  path = "minorUnits",
): Result<MinorUnits> {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) {
    return invalid(
      "invalid-minor-units",
      "Minor units must be a canonical unsigned integer string.",
      path,
    );
  }
  return { ok: true, value };
}

export function validateSignedMinorUnits(
  value: unknown,
  path = "minorUnits",
): Result<SignedMinorUnits> {
  if (typeof value !== "string" || !/^(?:0|-?[1-9]\d*)$/.test(value)) {
    return invalid(
      "invalid-signed-minor-units",
      "Signed minor units must be a canonical signed integer string.",
      path,
    );
  }
  return { ok: true, value };
}

export function validateMoney(
  value: unknown,
  path = "money",
): Result<Money> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return invalid("invalid-money", "Money must be an object.", path);
  }
  const record = value as Record<string, unknown>;
  const issues: Issue[] = [];
  const currency = validateCurrencyCode(record.currency, `${path}.currency`);
  if (!currency.ok) issues.push(...currency.issues);
  const minorUnits = validateMinorUnits(
    record.minorUnits,
    `${path}.minorUnits`,
  );
  if (!minorUnits.ok) issues.push(...minorUnits.issues);
  if (issues.length > 0) return failAll(issues);
  return {
    ok: true,
    value: {
      currency: record.currency as CurrencyCode,
      minorUnits: record.minorUnits as MinorUnits,
    },
  };
}

export function validatePositiveMoney(
  value: unknown,
  path = "money",
): Result<Money> {
  const money = validateMoney(value, path);
  if (!money.ok) return money;
  if (money.value.minorUnits === "0") {
    return invalid(
      "non-positive-amount",
      "Amount must be greater than zero.",
      `${path}.minorUnits`,
    );
  }
  return money;
}

export function createMoney(
  currency: unknown,
  minorUnits: unknown,
  path = "money",
): Result<Money> {
  return validateMoney({ currency, minorUnits }, path);
}

export function parseDecimalAmount(
  text: unknown,
  currency: unknown,
  path = "amount",
): Result<MinorUnits> {
  const spec = validateCurrencyCode(currency, `${path}.currency`);
  if (!spec.ok) return spec;
  if (typeof text !== "string" || !/^\d+(?:\.\d+)?$/.test(text)) {
    return invalid(
      "invalid-amount",
      "Amount must be an unsigned plain decimal string.",
      path,
    );
  }
  const dot = text.indexOf(".");
  const integerPart = dot === -1 ? text : text.slice(0, dot);
  const fractionPart = dot === -1 ? "" : text.slice(dot + 1);
  const normalizedFraction = fractionPart.replace(/0+$/, "");
  if (normalizedFraction.length > spec.value.minorDigits) {
    return invalid(
      "amount-precision",
      `Amount exceeds ${spec.value.minorDigits} fractional digit(s) for ${spec.value.code}.`,
      path,
    );
  }
  const scaled =
    spec.value.minorDigits === 0
      ? integerPart
      : integerPart +
        normalizedFraction.padEnd(spec.value.minorDigits, "0");
  return { ok: true, value: BigInt(scaled).toString() };
}

export function formatMinorUnits(
  minorUnits: unknown,
  currency: unknown,
  path = "money",
): Result<string> {
  const spec = validateCurrencyCode(currency, `${path}.currency`);
  if (!spec.ok) return spec;
  const units = validateMinorUnits(minorUnits, `${path}.minorUnits`);
  if (!units.ok) return units;
  if (spec.value.minorDigits === 0) return { ok: true, value: units.value };
  const padded = units.value.padStart(spec.value.minorDigits + 1, "0");
  const splitAt = padded.length - spec.value.minorDigits;
  return {
    ok: true,
    value: `${padded.slice(0, splitAt)}.${padded.slice(splitAt)}`,
  };
}

export function formatSignedMinorUnits(
  signedMinorUnits: unknown,
  currency: unknown,
  path = "money",
): Result<string> {
  const spec = validateCurrencyCode(currency, `${path}.currency`);
  if (!spec.ok) return spec;
  const units = validateSignedMinorUnits(
    signedMinorUnits,
    `${path}.minorUnits`,
  );
  if (!units.ok) return units;
  const negative = units.value.startsWith("-");
  const magnitude = negative ? units.value.slice(1) : units.value;
  const formatted = formatMinorUnits(magnitude, currency, path);
  if (!formatted.ok) return formatted;
  return { ok: true, value: negative ? `-${formatted.value}` : formatted.value };
}

export function minorUnitsToBigInt(
  minorUnits: unknown,
  path = "minorUnits",
): Result<bigint> {
  const units = validateMinorUnits(minorUnits, path);
  if (!units.ok) return units;
  return { ok: true, value: BigInt(units.value) };
}

export function signedMinorUnitsToBigInt(
  signedMinorUnits: unknown,
  path = "minorUnits",
): Result<bigint> {
  const units = validateSignedMinorUnits(signedMinorUnits, path);
  if (!units.ok) return units;
  return { ok: true, value: BigInt(units.value) };
}

export function bigIntToMinorUnits(value: bigint): Result<MinorUnits> {
  if (value < 0n) {
    return invalid(
      "negative-minor-units",
      "Unsigned minor units cannot be negative.",
      "minorUnits",
    );
  }
  return { ok: true, value: value.toString() };
}

export function bigIntToSignedMinorUnits(
  value: bigint,
): SignedMinorUnits {
  return value.toString();
}

export function addMinorUnits(
  a: unknown,
  b: unknown,
  path = "minorUnits",
): Result<MinorUnits> {
  const first = minorUnitsToBigInt(a, `${path}[0]`);
  if (!first.ok) return first;
  const second = minorUnitsToBigInt(b, `${path}[1]`);
  if (!second.ok) return second;
  return bigIntToMinorUnits(first.value + second.value);
}

export function subtractMinorUnits(
  a: unknown,
  b: unknown,
  path = "minorUnits",
): Result<MinorUnits> {
  const first = minorUnitsToBigInt(a, `${path}[0]`);
  if (!first.ok) return first;
  const second = minorUnitsToBigInt(b, `${path}[1]`);
  if (!second.ok) return second;
  return bigIntToMinorUnits(first.value - second.value);
}

export function sumMinorUnits(
  values: readonly unknown[],
  path = "minorUnits",
): Result<MinorUnits> {
  const issues: Issue[] = [];
  let total = 0n;
  for (let index = 0; index < values.length; index += 1) {
    const units = minorUnitsToBigInt(
      values[index] as unknown,
      `${path}[${index}]`,
    );
    if (!units.ok) issues.push(...units.issues);
    else total += units.value;
  }
  if (issues.length > 0) return failAll(issues);
  return bigIntToMinorUnits(total);
}

export function compareMinorUnits(
  a: unknown,
  b: unknown,
  path = "minorUnits",
): Result<-1 | 0 | 1> {
  const first = minorUnitsToBigInt(a, `${path}[0]`);
  if (!first.ok) return first;
  const second = minorUnitsToBigInt(b, `${path}[1]`);
  if (!second.ok) return second;
  if (first.value === second.value) return { ok: true, value: 0 };
  return { ok: true, value: first.value < second.value ? -1 : 1 };
}

export function directionToSigned(
  direction: unknown,
  minorUnits: unknown,
  path = "amount",
): Result<SignedMinorUnits> {
  if (direction !== "inflow" && direction !== "outflow") {
    return invalid(
      "invalid-direction",
      'Direction must be "inflow" or "outflow".',
      `${path}.direction`,
    );
  }
  const units = validateMinorUnits(minorUnits, `${path}.minorUnits`);
  if (!units.ok) return units;
  if (units.value === "0" || direction === "inflow") {
    return { ok: true, value: units.value };
  }
  return { ok: true, value: `-${units.value}` };
}

export interface ExchangeRate {
  readonly baseCurrency: CurrencyCode;
  readonly quoteCurrency: CurrencyCode;
  readonly rate: string;
  readonly asOfDate: string;
  readonly source: string;
  readonly fetchedAt: string;
}

function isValidCalendarDate(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days =
    month === 2
      ? leap
        ? 29
        : 28
      : [4, 6, 9, 11].includes(month)
        ? 30
        : 31;
  return day >= 1 && day <= days;
}

function isValidTimestamp(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!match) return false;
  if (!isValidCalendarDate(`${match[1]}-${match[2]}-${match[3]}`)) return false;
  if (
    Number(match[4]) > 23 ||
    Number(match[5]) > 59 ||
    Number(match[6]) > 59
  ) {
    return false;
  }
  if (match[7] !== undefined) {
    if (Number(match[7]) > 23 || Number(match[8]) > 59) return false;
  }
  return true;
}

export function validateExchangeRate(
  value: unknown,
  path = "exchangeRate",
): Result<ExchangeRate> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return invalid(
      "invalid-exchange-rate",
      "Exchange rate must be an object.",
      path,
    );
  }
  const record = value as Record<string, unknown>;
  const issues: Issue[] = [];
  const base = validateCurrencyCode(
    record.baseCurrency,
    `${path}.baseCurrency`,
  );
  if (!base.ok) issues.push(...base.issues);
  const quote = validateCurrencyCode(
    record.quoteCurrency,
    `${path}.quoteCurrency`,
  );
  if (!quote.ok) issues.push(...quote.issues);
  if (base.ok && quote.ok && base.value.code === quote.value.code) {
    issues.push({
      code: "invalid-exchange-rate",
      message: "Base and quote currencies must differ.",
      path: `${path}.quoteCurrency`,
    });
  }
  if (
    typeof record.rate !== "string" ||
    !/^\d+(?:\.\d+)?$/.test(record.rate) ||
    !/[1-9]/.test(record.rate)
  ) {
    issues.push({
      code: "invalid-exchange-rate",
      message: "Rate must be a positive plain decimal string.",
      path: `${path}.rate`,
    });
  }
  if (!isValidCalendarDate(record.asOfDate)) {
    issues.push({
      code: "invalid-date",
      message: "Rate date must be a valid YYYY-MM-DD date.",
      path: `${path}.asOfDate`,
    });
  }
  if (typeof record.source !== "string" || record.source.trim() === "") {
    issues.push({
      code: "invalid-exchange-rate",
      message: "Rate source must be a non-empty string.",
      path: `${path}.source`,
    });
  }
  if (!isValidTimestamp(record.fetchedAt)) {
    issues.push({
      code: "invalid-timestamp",
      message: "Rate fetchedAt must be a full ISO timestamp with offset.",
      path: `${path}.fetchedAt`,
    });
  }
  if (issues.length > 0) return failAll(issues);
  return {
    ok: true,
    value: {
      baseCurrency: record.baseCurrency as CurrencyCode,
      quoteCurrency: record.quoteCurrency as CurrencyCode,
      rate: record.rate as string,
      asOfDate: record.asOfDate as string,
      source: record.source as string,
      fetchedAt: record.fetchedAt as string,
    },
  };
}

export interface ConversionResult {
  readonly original: Money;
  readonly converted: Money;
}

function parseRateRatio(rate: string): { numerator: bigint; scale: number } {
  const dot = rate.indexOf(".");
  const integerPart = dot === -1 ? rate : rate.slice(0, dot);
  const fractionPart = dot === -1 ? "" : rate.slice(dot + 1);
  const normalizedFraction = fractionPart.replace(/0+$/, "");
  return {
    numerator: BigInt(integerPart + normalizedFraction),
    scale: normalizedFraction.length,
  };
}

export function convertMoney(
  money: unknown,
  rate: unknown,
  rounding: unknown,
  path = "conversion",
): Result<ConversionResult> {
  const issues: Issue[] = [];
  const validatedMoney = validateMoney(money, `${path}.money`);
  if (!validatedMoney.ok) issues.push(...validatedMoney.issues);
  const validatedRate = validateExchangeRate(rate, `${path}.rate`);
  if (!validatedRate.ok) issues.push(...validatedRate.issues);
  if (rounding !== "half-up" && rounding !== "half-even" && rounding !== "down") {
    issues.push({
      code: "invalid-rounding-mode",
      message: 'Rounding must be "half-up", "half-even", or "down".',
      path: `${path}.rounding`,
    });
  }
  if (issues.length > 0) return failAll(issues);

  if (!validatedMoney.ok || !validatedRate.ok) return failAll(issues);
  const sourceMoney = validatedMoney.value;
  const rateValue = validatedRate.value;
  if (sourceMoney.currency !== rateValue.baseCurrency) {
    return invalid(
      "exchange-rate-mismatch",
      "Money currency must match the exchange rate base currency.",
      `${path}.money.currency`,
    );
  }
  const baseSpec = getCurrencySpec(rateValue.baseCurrency);
  const quoteSpec = getCurrencySpec(rateValue.quoteCurrency);
  if (!baseSpec || !quoteSpec) {
    return invalid(
      "unsupported-currency",
      "Exchange rate currencies must be supported.",
      `${path}.rate`,
    );
  }
  const { numerator, scale } = parseRateRatio(rateValue.rate);
  const amount = BigInt(sourceMoney.minorUnits);
  const convertedNumerator =
    amount * numerator * 10n ** BigInt(quoteSpec.minorDigits);
  const convertedDenominator =
    10n ** BigInt(scale) * 10n ** BigInt(baseSpec.minorDigits);
  const quotient = convertedNumerator / convertedDenominator;
  const remainder = convertedNumerator % convertedDenominator;
  let rounded = quotient;
  if (rounding === "half-up") {
    if (remainder * 2n >= convertedDenominator) rounded = quotient + 1n;
  } else if (rounding === "half-even") {
    const twice = remainder * 2n;
    if (
      twice > convertedDenominator ||
      (twice === convertedDenominator && quotient % 2n === 1n)
    ) {
      rounded = quotient + 1n;
    }
  }
  const convertedUnits = bigIntToMinorUnits(rounded);
  if (!convertedUnits.ok) return convertedUnits;
  return {
    ok: true,
    value: {
      original: {
        currency: sourceMoney.currency,
        minorUnits: sourceMoney.minorUnits,
      },
      converted: {
        currency: rateValue.quoteCurrency,
        minorUnits: convertedUnits.value,
      },
    },
  };
}
