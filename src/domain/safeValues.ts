import {
  makeIssue,
  sortIssues,
  type DomainIssue,
  type DomainResult,
} from "./result";

function cyclicIssue(path: string): DomainIssue {
  return makeIssue(
    "cyclic-structure",
    "Value contains a cyclic reference and is not JSON-safe.",
    path,
  );
}

function nonJsonSafeIssue(path: string, message: string): DomainIssue {
  return makeIssue("non-json-safe", message, path);
}

function cloneInner(
  value: unknown,
  path: string,
  stack: Set<object>,
): DomainResult<unknown> {
  if (value === null || value === undefined) {
    return { ok: true, value };
  }
  if (
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return { ok: true, value };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return {
        ok: false,
        issues: [
          nonJsonSafeIssue(
            path,
            "Only finite numbers are JSON-safe values.",
          ),
        ],
      };
    }
    return { ok: true, value };
  }
  if (typeof value !== "object") {
    return {
      ok: false,
      issues: [
        nonJsonSafeIssue(
          path,
          "Only JSON-safe primitive and plain object/array values can be cloned.",
        ),
      ],
    };
  }

  if (Array.isArray(value)) {
    if (stack.has(value)) {
      return { ok: false, issues: [cyclicIssue(path)] };
    }
    stack.add(value);
    const result: unknown[] = [];
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.prototype.hasOwnProperty.call(value, index)) {
        stack.delete(value);
        return {
          ok: false,
          issues: [
            makeIssue(
              "sparse-array",
              "Arrays must not contain missing elements.",
              `${path}[${index}]`,
            ),
          ],
        };
      }
      const cloned = cloneInner(value[index], `${path}[${index}]`, stack);
      if (!cloned.ok) {
        stack.delete(value);
        return cloned;
      }
      result.push(cloned.value);
    }
    stack.delete(value);
    return { ok: true, value: result };
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return {
      ok: false,
      issues: [
        nonJsonSafeIssue(
          path,
          "Only plain objects are JSON-safe values.",
        ),
      ],
    };
  }
  if (stack.has(value)) {
    return { ok: false, issues: [cyclicIssue(path)] };
  }
  stack.add(value);
  const record = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !("value" in descriptor)) {
      stack.delete(value);
      return {
        ok: false,
        issues: [
          nonJsonSafeIssue(
            `${path}.${key}`,
            "Accessor properties are not JSON-safe values.",
          ),
        ],
      };
    }
    const cloned = cloneInner(
      descriptor.value,
      `${path}.${key}`,
      stack,
    );
    if (!cloned.ok) {
      stack.delete(value);
      return cloned;
    }
    Object.defineProperty(result, key, {
      value: cloned.value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  stack.delete(value);
  return { ok: true, value: result };
}

export function cloneJsonSafe<T>(
  value: T,
  path = "value",
): DomainResult<T> {
  try {
    return cloneInner(value, path, new Set<object>()) as DomainResult<T>;
  } catch {
    return {
      ok: false,
      issues: sortIssues([
        nonJsonSafeIssue(path, "Value could not be cloned as JSON-safe data."),
      ]),
    };
  }
}

function isJsonSafeInner(
  value: unknown,
  stack: Set<object>,
): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (stack.has(value)) return false;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.prototype.hasOwnProperty.call(value, index)) return false;
    }
    stack.add(value);
    for (let index = 0; index < value.length; index += 1) {
      if (!isJsonSafeInner(value[index], stack)) {
        stack.delete(value);
        return false;
      }
    }
    stack.delete(value);
    return true;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !("value" in descriptor)) return false;
  }
  stack.add(value);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (
      descriptor === undefined ||
      !("value" in descriptor) ||
      !isJsonSafeInner(descriptor.value, stack)
    ) {
      stack.delete(value);
      return false;
    }
  }
  stack.delete(value);
  return true;
}

export function isJsonSafeValue(value: unknown): boolean {
  try {
    return isJsonSafeInner(value, new Set<object>());
  } catch {
    return false;
  }
}
