import type { SpeakingLanguage } from "@yapbuddy/protocol";

/** One utterance of streaming STT over raw PCM16 mono 16 kHz. */
export interface LiveStt {
  write(pcm: Buffer): void;
  /** Transcript once the provider has flushed; rejects on error or timeout. */
  finish(): Promise<string>;
  close(): void;
}

export interface SttAdapter {
  live?(opts: { language: SpeakingLanguage | string }): LiveStt;
  readonly id: string;
  /** Stream/finalize user audio; returns transcript text */
  transcribe(audio: Buffer, opts: { language: SpeakingLanguage | string }): Promise<string>;
}

export type LlmMessage =
  | { role: "user" | "assistant" | "system"; content: string }
  | {
      role: "assistant";
      content?: string | null;
      tool_calls: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    }
  | { role: "tool"; tool_call_id: string; content: string };

export type LlmToolDef = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type LlmToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

export type LlmCompleteResult =
  | { kind: "text"; text: string }
  | { kind: "tool_calls"; calls: LlmToolCall[]; rawAssistant: LlmMessage };

/** When tools are offered: auto (model may skip) or required (must call at least one). */
export type LlmToolChoice = "auto" | "required";

export interface LlmAdapter {
  readonly id: string;
  complete(opts: {
    system: string;
    messages: LlmMessage[];
    tools?: LlmToolDef[];
    toolChoice?: LlmToolChoice;
  }): Promise<LlmCompleteResult>;
}

export interface TtsAdapter {
  readonly id: string;
  /** Full WAV (or provider container). Used for web + fillers. */
  synthesize(
    text: string,
    opts: { voiceId: string; language: SpeakingLanguage | string },
  ): Promise<Buffer>;
  /**
   * Raw PCM16 LE mono @ 16 kHz chunks for Stick early-start playback.
   * When absent, pipeline falls back to `synthesize` and wraps as WAV.
   */
  synthesizeStream?(
    text: string,
    opts: { voiceId: string; language: SpeakingLanguage | string },
  ): AsyncIterable<Buffer>;
}

/** Optional tool runner injected when a provider key is present. */
export type VoiceToolRunner = {
  definitions: LlmToolDef[];
  execute: (name: string, args: Record<string, unknown>) => Promise<unknown>;
};

export interface VoicePipelineResult {
  transcript: string;
  replyText: string;
  audio: Buffer;
  ttfaMs: number;
  /** True when PCM was pushed via onPcmChunk during TTS (Stick stream path). */
  streamedPcm?: boolean;
  metrics: {
    sttMs: number;
    llmMs: number;
    ttsMs: number;
    /** Time to first PCM chunk when streaming (subset of ttsMs). */
    ttsFirstByteMs?: number;
  };
}

/** Mid-turn progress (e.g. spoken “searching…” filler before Serper). */
export type VoiceProgressEvent = {
  type: "searching";
  text: string;
  audio: Buffer;
};

export type VoiceProgressHandler = (event: VoiceProgressEvent) => Promise<void>;
