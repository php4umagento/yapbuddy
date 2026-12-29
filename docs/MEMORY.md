# Memory

## Shared and independent memory

The conversation and compaction rules below describe shared Buddy memory.
Independent Sticks use a private profile and the last six exchanges for context.
The owner can change the profile but cannot read private conversations through
the shared memory editor or account export. Confirming a return to shared mode
erases that private profile and its alerts. See device isolation and pending
hardware checks.

## What we store

| Data | Retention | Notes |
|---|---|---|
| Conversation turns | Rolling window | Last ~12–16 kept for LLM; older folded into brief; **secrets redacted** before write |
| Profile brief | Soft daily compaction | Structured facts + short dialogue residue (no PANs / keys / gov IDs) |
| Persona | Until user changes | See PERSONA.md |
| Client last-seen | Always (pairing ops) | Battery %, RSSI, fw on `clients` row |
| Battery samples | Only if basic telemetry allowed | `battery_samples` — TELEMETRY.md |
| Payments | Stripe only | We store `stripe_customer_id`, never card numbers — [SECURITY.md](SECURITY.md) |
| Personal ledger | Rolling ~30 days | Water / calories / spend / custom — **not** this brief; see [LEDGER.md](LEDGER.md) |

One buddy ≈ **one continuous conversation**. We do **not** wipe chat every morning — that would feel amnesiac. Instead:

1. **Prompt window** — only the last ~12 turns go to the LLM each turn.
2. **Fact extract** — regex (EN/PL/FR) pulls `name` / `lives` / `people` / `likes` / `dislikes` / `works` into the brief on user turns (no extra LLM call).
3. **First-run onboarding** — Core also writes `name` / `lives` (+ `homeCity`) / `likes` during the skippable intro (see PERSONA.md). Same brief keys agents use.
4. **Compaction** — when stored turns exceed ~28, or the UTC day rolls vs `memory_brief_day`, older turns are folded into `memory_brief` (≤1200 chars) and deleted from `memory_turns`. Structured fact lines stay at the front so dialogue residue cannot push them out.
5. **Brief** — cold-start / long-arc facts survive; daily Stick weather/news/check-in can greet by remembered name.

## Interfaces

`MemoryService` in Core:

- `appendTurn(accountId, buddyId, turn)`
- `getContext(accountId, buddyId): { brief, recentTurns }`
- `updateBrief(buddyId, brief, day?)`
- `maybeCompact(buddyId)` — called after each spoken turn

No provider-specific memory APIs in v1 — Postgres only.
