# Persona

Stored on `buddies` and synced to all clients via `persona.updated`.

**One buddy row (and `memory_turns`) per catalog character per account.** Switching character activates that conversation via `accounts.active_buddy_id` — it does not rewrite the previous character’s history. Ops assign still uses `POST /api/admin/character`.

**Character identity is backend-owned.** Web and Stick clients must not choose animal, voice, language, or display name. They only render what Core assigns.

Catalog: `apps/core/src/services/characters.ts`.

**Docker:** catalog / animal / picker changes need a **Core (+ usually Web) image rebuild** before `/admin` can assign new characters. Source edits alone are not enough — see [DOCKER.md](DOCKER.md)#when-agents--humans-must-rebuild-docker.

Canonical id: `{animal}_{en_gb|en_us|en_ca|pl|fr|fr_ca|es_mx|hi}_{gender}`. Animals today: `cat`, `dog`, `fox`, `panda`, `caveman`. Speaking langs: `en-GB`, `en-US`, `en-CA`, `pl`, `fr`, `fr-CA`, `es-MX`, `hi`. (JA / ZH-CN retired.)

| Id | Animal | Lang | Gender | ElevenLabs voice |
|---|---|---|---|---|
| `cat_en_gb_male` | cat | en-GB | male | Bloodgrin |
| `cat_en_gb_female` | cat | en-GB | female | Eliza Nightshade |
| `cat_en_us_male` | cat | en-US | male | Callum (Husky Trickster) |
| `cat_en_us_female` | cat | en-US | female | Kristen Cold Evil Queen (American) |
| `cat_en_ca_male` | cat | en-CA | male | Callum (shared US) |
| `cat_en_ca_female` | cat | en-CA | female | Kristen (shared US villain) |
| `cat_pl_male` | cat | pl | male | Crazy Eddie |
| `cat_pl_female` | cat | pl | female | Aerisita |
| `cat_fr_male` | cat | fr | male | Mad Scientist (interim multilingual villain) |
| `cat_fr_female` | cat | fr | female | Brittney Wicked (interim) |
| `cat_fr_ca_male` | cat | fr-CA | male | Mad Scientist (interim) |
| `cat_fr_ca_female` | cat | fr-CA | female | Brittney (interim) |
| `cat_es_mx_male` | cat | es-MX | male | Mad Scientist (interim) |
| `cat_es_mx_female` | cat | es-MX | female | Brittney (interim) |
| `cat_hi_male` | cat | hi | male | Mad Scientist (interim) |
| `cat_hi_female` | cat | hi | female | Brittney (interim) |

Same matrix for `dog_*`, `fox_*`, `panda_*`, and `caveman_*` (80 characters total). Caveman defaults to rude tone; speech is locked to short broken caveman talk (`CAVEMAN SPEECH LOCK` in `persona.ts` — Me/No grammar, tiny clauses, facts kept accurate).

Ear-picked keepers: see `VOICE_LIBRARY_KEEPERS` in `characters.ts`. EN-GB is Bloodgrin/Eliza (British). EN-US/EN-CA use Callum + Kristen (Feagol retired — too slow/quiet). FR / FR-CA / es-MX / HI remain interim — Mad Scientist / Brittney.

Tone + identity: `toneSystemPrompt` in `persona.ts` puts name, animal, gender, language, and tone in the LLM system prompt every turn (self-knowledge for “who are you?”), plus species flavor (cat / dog / fox / panda / caveman), and `cultureFlavor.ts` for language/country everyday texture (PL pickles & tea jokes, MX tacos & órale, etc.) — bonding stereotypes, not punch-downs. Buddies must not break character as a generic chatbot.

Voice switch (Stick / Talk): Core parses magic phrases deterministically — `switch animal to fox`, `switch gender` (flip), `switch tone to rude`, `be a male fox` — then acks in the new character. STT often hears “male fox” as “mailbox”; that is rewritten before the gate.

Legacy aliases still resolve: `cat` / `cat_en_male` → `cat_en_gb_male`, `fox` → `fox_pl_female`, etc. Stored `speaking_language=en` migrates to `en-GB`.

Default for new accounts: `DEFAULT_CHARACTER_ID` (default `cat_en_gb_male`).  
Ops assign: `POST /api/admin/character` while signed in as `role=admin` (or break-glass header `x-yapbuddy-admin-secret`) with body `{ "email", "characterId" }`.

Clients may PATCH only preferences (`tone`, `softMode`, `proactivePerDay`, `quietHours`, `webSearchEnabled`, `brainMode`, `homeCity`). Attempts to change character fields return `403 character_locked`.

`softMode` (default off): when on, Core coerces rude/sarcastic/grumpy → kind and appends a PG household policy to the voice prompt (ADR 0014). Not child mode.

`webSearchEnabled` (default on): when false, Core never calls Serper even if `SERPER_API_KEY` is set. Account page toggle.

`brainMode`: coarse `buddy` | `agent`, derived from the **account-wide** `brainBackend` (`buddy | hermes | openclaw | pipedream | webhook`) + `brainDirection` (`one_way | two_way`), both also on the persona. Set them via `PATCH /api/account/agent`; a legacy `brainMode: "agent"` patch maps to Hermes two-way only when the account is on Buddy ([AGENTS.md](AGENTS.md), ADR 0012).

```ts
{
  buddyId: string
  displayName: string
  animal: "cat" | "dog" | "fox" | "frog" | "panda" | "robot" | "caveman"
  gender: "female" | "male"
  tone: "rude" | "funny" | "kind" | "sarcastic" | "grumpy"
  softMode?: boolean // default false — PG household replies when true
  speakingLanguage: "en-GB" | "en-US" | "en-CA" | "pl" | "fr" | "fr-CA" | "es-MX" | "hi"
  voiceProviderVoiceId: string
  proactivePerDay: 0 | 1 | 2
  quietHours: { start: string; end: string; tz: string } // "HH:mm"
  brainMode: "buddy" | "agent" // derived from brainBackend
  brainBackend?: "buddy" | "hermes" | "openclaw" | "pipedream" | "webhook" // account-wide
  brainDirection?: "one_way" | "two_way" // ignored for buddy
  homeCity?: string
  onboardingStatus: "needed" | "asking_name" | "asking_city" | "asking_likes" | "done" | "skipped"
}
```

## First-run onboarding

New buddies start at `needed`. On first connect, Core asks **name → home city → likes** (unbilled). User can skip anytime:

- Speak `skip` / `pomiń` / `passer` / `saltar` / … (Stick or web PTT)
- Web: **Skip intro** → `onboarding.skip`
- Status becomes `skipped` or `done`; answers land in `memory_brief` (+ `homeCity`)

Existing accounts are backfilled to `done` in migration `0012_onboarding.sql`. Hermes / OpenClaw read the same facts via `GET /api/agents/profile` (see [AGENTS.md](AGENTS.md)).

UI chrome locale (`en` | `pl` | `fr` | `es` | `hi`) follows speaking language via `uiLocaleFromSpeaking` (en-* → `en`; fr / fr-CA → `fr`; es-MX → `es`). Stick chrome before pairing uses the starting language set at flash ([PROVISIONING.md](PROVISIONING.md#starting-stick-language)).

## Face media / Stick

| Surface | Animals with faces |
|---|---|
| Web (`apps/web/public/characters/`) | Catalog animals: `cat` / `fox` (idle webp+mp4 + talk loops); `caveman` / `dog` / `panda` idle+talk stills (`{animal}-{male\|female}-{idle\|talk}.webp`) |
| Stick (`firmware/src/faces/`) | `cat` / `dog` / `fox` / `panda` / `caveman` — all six poses from character webps via `gen_face_assets.py` |

Core assigns animal/voice/persona. Stick draws the matching JPG after the face headers are flashed/OTA’d.

**Stick multi-frame emotion (not a 21-emoji pack)**

| Pose | Source | When |
|---|---|---|
| `idle` | webp | Default / listen / think |
| `talk` | separate near-idle webp | Talking — flaps with idle ~300 ms; mouth only slightly open, same character as idle |
| `blink` | separate webp (closed lids) | Occasional idle blink (~3–5 s) |
| `sleepy` | separate webp | Sleep / offline |
| `happy` | separate webp | Job-done / pleased |
| `sad` | separate webp | Sad / soft failure |

**Shipping Stick faces for a new animal**

1. Add `{animal}-{male\|female}-{idle\|talk\|blink\|sleepy\|happy\|sad}.webp` under `apps/web/public/characters/` (match caveman naming). Restart Compose `web` so new files are not stuck as cached 404s.
2. Append a row in `firmware/tools/gen_face_assets.py` `CHARACTERS` → run `.venv-faces/bin/python firmware/tools/gen_face_assets.py` (needs Pillow). Regenerates headers **and** `faces.h`.
3. Flash / OTA a new firmware build (face bytes are compiled in — Core alone cannot fix Stick faces).
