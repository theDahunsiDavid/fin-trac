# FinTrac Domain Contracts

Pure, storage-independent contracts and deterministic calculations for the
canonical peAcc domain model (Item 3). Everything in `src/domain/` is
side-effect free: no Dexie, Supabase, React, DOM, storage, network, backend,
auth, crypto-algorithm, or agent code. Existing legacy backup, persistence, and
UI code are unchanged by this item.

## Module layout

- `result.ts` — `DomainResult<T>`, `DomainIssue`, deterministic issue sorting.
- `safeValues.ts` — prototype-safe, cycle-safe JSON cloning and validation used by
  raw-record and snapshot validators.
- `ids.ts` — opaque identifier aliases and non-empty validation.
- `dates.ts` — `IsoDate`, `IsoMonth`, `IsoTimestamp` parsing/validation, month
  ranges, date differences, and comparisons without local-timezone getters.
- `money.ts` — minor-unit string money, currency table, exact decimal parsing,
  BigInt arithmetic, exchange rates, and explicit-rounding conversion.
- `ownership.ts` — workspaces, memberships, financial accounts, read-only
  account shares, categories, and payees.
- `access.ts` — centralized access policy (`owner-write`, `shared-read`,
  `none`), personal/workspace views, and collection mutation checks.
- `ledger.ts` — immutable entries, provenance, receipt allocations, refunds,
  correction chains, and effective-entry folding.
- `transfers.ts` — atomic two-leg transfer groups, cross-currency settlement,
  and transfer-group corrections.
- `projections.ts` — per-account balances, net worth by currency, and
  income/expense summaries through a date.
- `ingestion.ts` — source documents, ingest observations, conservative
  reconciliation, and observation promotion.
- `balances.ts` — balance observations and exact drift comparison.
- `goals.ts` — goals, goal movements, and exact progress.
- `budgets.ts` — monthly budgets and same-currency budget status.
- `planning.ts` — recurring obligations, expected income, and safe-to-spend
  contract types.
- `decision.ts` — proposed purchases, decision context snapshots, reviews, and
  recorded outcomes.
- `envelope.ts` — E2EE encrypted record envelope metadata contracts.
- `legacyImport/legacyAdapter.ts` — the only module allowed to touch the pure
  legacy backup parser; wraps parser/validation errors as domain issues.
- `legacyImport/planner.ts` — pure, atomic, idempotent legacy backup v1 import
  planner with injected IDs and timestamps.

There is no root barrel; modules use relative imports. Foundational modules
(`result.ts`, `ids.ts`, `dates.ts`, `money.ts`) import no domain peers.

## Core invariants

- **Exact money**: authoritative amounts are canonical positive minor-unit
  strings with a supported ISO currency and explicit direction. Arithmetic uses
  `BigInt`; decimal input is parsed digit-by-digit without binary floats or
  rounding. Zero is only permitted where the contract allows it. Unknown
  currencies and unsupported precision are rejected, never rounded.
- **Dates**: canonical effective local dates, optional full ISO occurrence
  instants with explicit offsets, optional posting dates, and timezones are kept
  separate and preserved as written. Nothing is inferred from record timestamps.
- **Ownership and sharing**: financial accounts belong to their owner and can be
  read-only shared into a workspace. Only the account owner writes. Visibility
  requires active shares and active workspace membership. Categories and payees
  belong to their owner and are read-only to others. Revoked or invalid
  references deny by default.
- **Immutable ledger with corrections**: entries are never updated or deleted.
  Corrections are full replacement or reversal chains with acyclic supersession
  and deterministic head folding. Multiple active heads conflict. Fundamental
  entry identity, account, kind, and currency cannot be changed by a correction.
- **Transfer-group integrity**: every transfer has exactly two linked legs
  (source outflow, destination inflow). Both actual settlement amounts are
  authoritative and preserved for cross-currency transfers; the exchange rate is
  sourced, dated provenance and is not required to equal the settlement product.
  Fees are separate linked expense entries. Transfer corrections target the
  group, never an individual leg.
- **Allocations and refunds**: receipt allocations must sum exactly to the
  target entry's effective amount. Refunds match the original expense account
  and currency, cannot chain, and cannot exceed the original's effective amount,
  independent of input order. Reversed originals have zero effect.
- **Projections**: invalid data returns issues and never partial totals.
  Balances use the same inflow-positive/outflow-negative net-worth sign for
  assets and liabilities. Transfer legs affect balances only and never become
  income or expense. Currencies are never summed together without explicit
  caller conversion.
- **Conservative ingestion**: observations are non-authoritative evidence.
  Exact duplicates by source record or non-empty stable provider/external ID are
  no-ops. Auto-promotion requires owner-write access, an explicit account, a
  valid positive amount/date, and a stable external ID with no possible match.
  Transfer candidates, refund candidates, unknown kinds, missing stable IDs, and
  ambiguous matches always require review. No fuzzy matching or inference.
- **Goals and budgets**: goal progress is starting amount plus explicitly linked
  contributions minus withdrawals; linked transfers count once and transfer
  legs cannot be linked. Monthly budgets are same-currency only; category scope
  uses exact allocations for split entries and flags incomplete split refunds or
  relevant foreign-currency data as incomplete instead of converting.
- **Decision and E2EE contracts only**: assessments and reasons are
  caller-supplied values; recording an outcome returns a new review and never
  writes ledger entries or alters accounts, budgets, or goals. Envelopes contain
  allowlisted opaque encrypted metadata only and reject plaintext finance fields
  at every level; client local revision and server ack revision stay independent.
- **Legacy backup v1 import**: the planner preserves raw records and legacy IDs,
  maps dates/types conservatively, reuses owner categories by exact
  case-sensitive name, creates missing categories once, and never infers
  transfers, refunds, payees, accounts, splits, or precision. Same-file
  fingerprint/destination repeats are no-ops; conflicting fingerprints or legacy
  ID collisions invalidate the whole file atomically; generated IDs are
  injected and must not collide. The same-fingerprint no-op trusts the
  caller-provided fingerprint matched to an existing source document for the
  same owner/destination before canonical re-analysis; callers must not supply
  a fingerprint inconsistent with the file contents.

## Deferred work

These contracts intentionally exclude: Dexie/replica schema migration and
outbox persistence; Supabase/auth/RLS/backend implementation; E2EE algorithms,
key generation, distribution, rotation, and recovery; ingestion parsers and UI;
multi-currency aggregation and rate selection; goal/budget UI; the safe-to-spend
calculator and reserve/confidence rules (Item 9); assessment/affordability
rules and explanations (Item 13); scheduled disbursement; and any agent or
Bedrock integration.
