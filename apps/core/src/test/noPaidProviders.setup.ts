/**
 * Tests must not spend provider quota, even when the developer shell has keys.
 * Integration Core also forces VOICE_MOCK=1 in the harness.
 */
process.env.VOICE_MOCK = "1";
for (const key of [
  "OPENAI_API_KEY",
  "DEEPGRAM_API_KEY",
  "ELEVENLABS_API_KEY",
  "CARTESIA_API_KEY",
  "ANTHROPIC_API_KEY",
  "SERPER_API_KEY",
]) {
  delete process.env[key];
}
