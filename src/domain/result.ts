export interface DomainIssue {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

export type DomainResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly DomainIssue[] };

export function makeIssue(
  code: string,
  message: string,
  path?: string,
): DomainIssue {
  return path === undefined ? { code, message } : { code, message, path };
}

export function sortIssues(issues: readonly DomainIssue[]): DomainIssue[] {
  const dense = Array.from(issues as readonly unknown[]).map((issue, index) => {
    if (
      issue !== null &&
      typeof issue === "object" &&
      typeof (issue as DomainIssue).code === "string" &&
      typeof (issue as DomainIssue).message === "string"
    ) {
      return issue as DomainIssue;
    }
    return makeIssue(
      "invalid-issue",
      "Issue entry is missing or malformed.",
      `issues[${index}]`,
    );
  });
  return dense.sort((a, b) => {
    const pathA = a.path ?? "";
    const pathB = b.path ?? "";
    if (pathA !== pathB) return pathA < pathB ? -1 : 1;
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    if (a.message !== b.message) return a.message < b.message ? -1 : 1;
    return 0;
  });
}

export function ok<T>(value: T): DomainResult<T> {
  return { ok: true, value };
}

export function fail<T = never>(
  issues: DomainIssue | readonly DomainIssue[],
): DomainResult<T> {
  const list = Array.isArray(issues) ? issues : [issues];
  return { ok: false, issues: sortIssues(list) };
}

export function combineIssues(
  issues: readonly DomainIssue[],
  issue: DomainIssue,
): DomainIssue[] {
  return [...issues, issue];
}
