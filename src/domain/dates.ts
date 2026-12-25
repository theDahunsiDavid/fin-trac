export type IsoDate = string;
export type IsoTimestamp = string;
export type IsoMonth = string;

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly issues: readonly {
        readonly code: string;
        readonly message: string;
        readonly path?: string;
      }[];
    };

function invalid<T>(code: string, message: string, path?: string): Result<T> {
  return {
    ok: false,
    issues: [path === undefined ? { code, message } : { code, message, path }],
  };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function validateDateParts(
  year: number,
  month: number,
  day: number,
  path?: string,
): Result<{ year: number; month: number; day: number }> {
  if (month < 1 || month > 12) {
    return invalid("invalid-date", "Month must be between 01 and 12.", path);
  }
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    return invalid(
      "invalid-date",
      `Day must be between 01 and ${String(maxDay).padStart(2, "0")} for the given month.`,
      path,
    );
  }
  return { ok: true, value: { year, month, day } };
}

export function parseIsoDate(
  value: unknown,
  path = "date",
): Result<IsoDate> {
  if (typeof value !== "string") {
    return invalid("invalid-date", "Date must be a YYYY-MM-DD string.", path);
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return invalid("invalid-date", "Date must use YYYY-MM-DD format.", path);
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const parts = validateDateParts(year, month, day, path);
  if (!parts.ok) return parts;
  return { ok: true, value };
}

export function parseIsoTimestamp(
  value: unknown,
  path = "timestamp",
): Result<IsoTimestamp> {
  if (typeof value !== "string") {
    return invalid(
      "invalid-timestamp",
      "Timestamp must be a full ISO date-time string with an explicit offset.",
      path,
    );
  }
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-](\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!match) {
    return invalid(
      "invalid-timestamp",
      "Timestamp must include seconds and a Z or ±HH:MM offset.",
      path,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  const dateParts = validateDateParts(year, month, day, path);
  if (!dateParts.ok) {
    return invalid(
      "invalid-timestamp",
      "Date components are out of range.",
      path,
    );
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return invalid(
      "invalid-timestamp",
      "Clock components are out of range.",
      path,
    );
  }
  if (match[8] !== "Z") {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 23 || offsetMinute > 59) {
      return invalid(
        "invalid-timestamp",
        "Offset components are out of range.",
        path,
      );
    }
  }
  return { ok: true, value };
}

export function parseIsoMonth(
  value: unknown,
  path = "month",
): Result<IsoMonth> {
  if (typeof value !== "string") {
    return invalid("invalid-month", "Month must be a YYYY-MM string.", path);
  }
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) {
    return invalid("invalid-month", "Month must use YYYY-MM format.", path);
  }
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    return invalid("invalid-month", "Month must be between 01 and 12.", path);
  }
  return { ok: true, value };
}

export interface MonthRange {
  readonly start: IsoDate;
  readonly endExclusive: IsoDate;
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

export function monthRange(month: IsoMonth): Result<MonthRange> {
  const parsed = parseIsoMonth(month, "month");
  if (!parsed.ok) return parsed;
  const year = Number(parsed.value.slice(0, 4));
  const monthNumber = Number(parsed.value.slice(5, 7));
  if (monthNumber === 12 && year === 9999) {
    return invalid(
      "date-overflow",
      "Month range exceeds the supported ISO date year 9999.",
      "month",
    );
  }
  const start: IsoDate = `${pad(year, 4)}-${pad(monthNumber)}-01`;
  const nextYear = monthNumber === 12 ? year + 1 : year;
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
  const endExclusive: IsoDate = `${pad(nextYear, 4)}-${pad(nextMonth)}-01`;
  return { ok: true, value: { start, endExclusive } };
}

export function compareIsoDates(a: IsoDate, b: IsoDate): -1 | 0 | 1 {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function daysFromCivil(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear =
    Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

export function daysBetweenDates(
  from: IsoDate,
  to: IsoDate,
): Result<number> {
  const parsedFrom = parseIsoDate(from, "from");
  if (!parsedFrom.ok) return parsedFrom;
  const parsedTo = parseIsoDate(to, "to");
  if (!parsedTo.ok) return parsedTo;
  const toParts = (date: IsoDate) => [
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)),
    Number(date.slice(8, 10)),
  ] as const;
  const [fy, fm, fd] = toParts(parsedFrom.value);
  const [ty, tm, td] = toParts(parsedTo.value);
  return {
    ok: true,
    value: daysFromCivil(ty, tm, td) - daysFromCivil(fy, fm, fd),
  };
}

export function datesWithinMonth(
  dates: readonly IsoDate[],
  month: IsoMonth,
): Result<IsoDate[]> {
  const range = monthRange(month);
  if (!range.ok) return range;
  const issues: { code: string; message: string; path: string }[] = [];
  const included: IsoDate[] = [];
  for (let index = 0; index < dates.length; index += 1) {
    const date = dates[index] as unknown;
    const parsed = parseIsoDate(date, `dates[${index}]`);
    if (!parsed.ok) {
      for (const issue of parsed.issues) {
        issues.push({
          code: issue.code,
          message: issue.message,
          path: issue.path ?? `dates[${index}]`,
        });
      }
      continue;
    }
    if (
      compareIsoDates(parsed.value, range.value.start) >= 0 &&
      compareIsoDates(parsed.value, range.value.endExclusive) < 0
    ) {
      included.push(parsed.value);
    }
  }
  if (issues.length > 0) {
    issues.sort((a, b) => {
      if (a.path !== b.path) return a.path < b.path ? -1 : 1;
      if (a.code !== b.code) return a.code < b.code ? -1 : 1;
      return a.message < b.message ? -1 : a.message > b.message ? 1 : 0;
    });
    return { ok: false, issues };
  }
  included.sort(compareIsoDates);
  return { ok: true, value: included };
}
