# Voice pipeline

**Weather on the Stick:** it has no location, so the buddy asks for a city or country when none was given, then reads Open-Meteo (free non-commercial tier; works with web search off).

Cascaded streaming: **STT → LLM → TTS**. Realtime APIs are Phase 4 optional adapters only.

## Hosted / quality defaults

| Role | Provider | Model |
|---|---|---|
| STT | Deepgram | Nova-3 streaming (`en` / `pl`) |
| LLM | OpenAI | `gpt-5.4-mini` |
| TTS | ElevenLabs | `eleven_v4_turbo` (stream REST; audio tags `[pause]`/`[laughs]`; ~Flash TTFA) |

Fallbacks: ElevenLabs Scribe (STT), Anthropic Haiku (LLM), Cartesia Sonic 3.6 (TTS).

OpenAI-only path is allowed for bring-up; **TTFA will miss the 2.5s target** with OpenAI TTS.

## Singing (shipped — approach A)

PTT “sing” / “sing a song” (and locale equivalents) hits a curated `[sings]` lyric pool → same ElevenLabs TTS / `audio.stream` path as banter. Original / nursery lines only; no Eleven Music. See ROADMAP.md.

## Latency budget (P50)

| Stage | Budget |
|---|---|
| Stream while PTT held | 0 ms after release for buffered audio |
| STT usable text | ≤ 400 ms |
| LLM first token | ≤ 500 ms |
| TTS first audio | ≤ 400 ms |
| Network + decode | ≤ 200 ms |
| **Total TTFA** | **≤ 2.5 s** |

Search turns: moderation and Serper run **in parallel** (blocked turns discard the search). Home-city weather prefetches Open-Meteo beside the LLM. Banter stays on the single-LLM path via `toolGate`.

Stick replies: ElevenLabs PCM is streamed as `audio.stream` + binary frames so playback starts on the first ~128 ms chunk (TTFA uses `ttsFirstByteMs`). Web still gets one full WAV.

Measure with `pnpm measure:ttfa` (`scripts/measure-ttfa.ts`).

## Adapter interface

Implementations live under `apps/core/src/voice/adapters/`. Business logic must not import provider SDKs directly — only adapter interfaces from the voice module.
