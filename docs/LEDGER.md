# Personal ledgers

Thin Core-owned short-term **named ledgers** (books) for water, calories, spend, holiday fund, etc. **Not** memory (`memory_brief` / fact keys). Hermes / OpenClaw / Pipedream remain the place for richer life tracking.

## Model

- One account → many **books** (ledger names), each with many **entries**.
- Entry fields: `book`, `kind` (calories / water / spend / custom), `amount`, `unit`, `label`, `note`, `at`.
- Books are created implicitly on first `add` with that `book` name — no separate registry table.
- Account-scoped (switching character does not fork ledgers).

## Which book?

Resolution order (proactive — avoid asking):

1. Explicit `book` if the user named a ledger.
2. **Infer** from `kind` / units / label against existing books — prefer a book that already has that kind (e.g. water logs → `hydration`), else name/token match (`water` ↔ `hydration`).
3. Else **`default`**.

Query with no book and no kind cue across several ledgers may return a short overview.

## Retention (locked)

- Rolling **30 days**. Rows with `at` older than that are deleted permanently.
- Prune runs on write/list and on the proactive scheduler tick (`onTick`).
- No archive / export in v1.

## Voice (buddy brain only)

When the utterance looks like a ledger ask, Core offers the `ledger` tool (`add` / `remove` / `query` / `books`) and injects known books + today’s / yesterday’s / 7-day totals. Query `range` is `today | yesterday | week | month`. Spoken replies stay short (~160 chars).

Agent backends (Hermes / OpenClaw / …) do **not** get this tool on the buddy path — switch Brain to an agent for richer skills.

## Account UI

Account → Ledgers: filter by book, list rows, delete one, clear one book or all.

## HTTP

| Path | Role |
|---|---|
| `GET /api/account/ledger?book=` | `{ retentionDays, books, book, totalsToday, entries }` |
| `POST /api/account/ledger` | `{ kind, book?, amount?, unit?, label?, note? }` — `book` defaults to `default` |
| `DELETE /api/account/ledger/:id` | remove one |
| `DELETE /api/account/ledger?book=` | clear one book or all |

## Service

`LedgerService`: `add`, `removeById`, `removeLast`, `list`, `listBooks`, `sum`, `totals`, `totalsByBook`, `clear`, `pruneExpired`, `promptSummary`.
