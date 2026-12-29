import { stripAudioTags } from "../deslop.js";
import { voiceSignal } from "../httpTimeout.js";
import { expandUnitsForSpeech } from "../speakUnits.js";
import type { LlmAdapter, SttAdapter, TtsAdapter } from "../types.js";

// Fastest in our Polish/English voice-turn timing (Nov 2026); gpt-6-luna is the cheaper, ~0.3 s slower option.
const LLM_MODEL = "gpt-5.4-mini";

export function createOpenAiStt(apiKey: string, local?: { url: string; model: string; voice?: string }): SttAdapter {
  return {
    id: local ? "local-stt" : "openai-stt",
    async transcribe(audio, opts) {
      const form = new FormData();
      const bytes = new Uint8Array(audio);
      form.append("file", new Blob([bytes], { type: "audio/wav" }), "audio.wav");
      form.append("model", local?.model ?? "gpt-4o-transcribe");
      form.append("language", opts.language.split("-")[0]!);
      const res = await fetch(`${local?.url ?? "https://api.openai.com/v1"}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: voiceSignal("stt"),
      });
      if (!res.ok) throw new Error(`OpenAI STT failed: ${res.status}`);
      const json = (await res.json()) as { text?: string };
      return json.text?.trim() || "";
    },
  };
}

export function createOpenAiLlm(apiKey: string, local?: { url: string; model: string; voice?: string }): LlmAdapter {
  return {
    id: local ? "local-llm" : "openai-llm",
    async complete({ system, messages, tools, toolChoice }) {
      const body: Record<string, unknown> = {
        model: local?.model ?? LLM_MODEL,
        ...(local ? { max_tokens: 90 } : { reasoning_effort: "none", max_completion_tokens: 90 }),
        stream: false,
        // Voice replies stay short — long text → multi-second ElevenLabs synth.
        messages: [{ role: "system", content: system }, ...messages],
      };
      if (tools?.length) {
        body.tools = tools.map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));
        body.tool_choice = toolChoice === "required" ? "required" : "auto";
      }
      const res = await fetch(`${local?.url ?? "https://api.openai.com/v1"}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: voiceSignal("llm"),
      });
      if (!res.ok) throw new Error(`OpenAI LLM failed: ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id: string;
              type: "function";
              function: { name: string; arguments: string };
            }>;
          };
        }>;
      };
      const message = json.choices?.[0]?.message;
      const toolCalls = message?.tool_calls;
      if (toolCalls?.length) {
        return {
          kind: "tool_calls",
          rawAssistant: {
            role: "assistant",
            content: message?.content ?? null,
            tool_calls: toolCalls,
          },
          calls: toolCalls.map((c) => {
            let args: Record<string, unknown>;
            try {
              args = JSON.parse(c.function.arguments || "{}") as Record<string, unknown>;
            } catch {
              args = { raw: c.function.arguments };
            }
            return { id: c.id, name: c.function.name, args };
          }),
        };
      }
      return { kind: "text", text: message?.content?.trim() || "" };
    },
  };
}

export function createOpenAiTts(apiKey: string, local?: { url: string; model: string; voice?: string }): TtsAdapter {
  return {
    id: local ? "local-tts" : "openai-tts",
    async synthesize(text, opts) {
      const res = await fetch(`${local?.url ?? "https://api.openai.com/v1"}/audio/speech`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: local?.model ?? "gpt-4o-mini-tts",
          voice: local?.voice ?? (/^(alloy|echo|nova|onyx|shimmer|sage|ash|coral|fable|ballad|verse)$/.test(opts.voiceId) ? opts.voiceId : "alloy"),
          input: expandUnitsForSpeech(stripAudioTags(text), opts.language),
          response_format: "wav",
        }),
        signal: voiceSignal("tts"),
      });
      if (!res.ok) throw new Error(`OpenAI TTS failed: ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
