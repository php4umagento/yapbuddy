import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { buddies } from "../db/schema.js";
import { SPOKEN_MAX_CHARS, capSpokenReply, deslopSpeech } from "../voice/deslop.js";

/** Store a job-done / proactive agent line for the next Stick/web welcome. */
export async function queueAgentSpeak(db: Db, buddyId: string, text: string): Promise<void> {
  // Keep audio tags for later ElevenLabs TTS; captions strip on play.
  const clean = capSpokenReply(deslopSpeech(text.trim()), {
    maxChars: SPOKEN_MAX_CHARS,
  });
  if (!clean) return;
  await db.update(buddies).set({ pendingAgentSpeak: clean }).where(eq(buddies.id, buddyId));
}

export async function takePendingAgentSpeak(db: Db, accountId: string): Promise<string> {
  const rows = await db.select().from(buddies).where(eq(buddies.accountId, accountId)).limit(1);
  const buddy = rows[0];
  const text = (buddy?.pendingAgentSpeak ?? "").trim();
  if (!buddy || !text) return "";
  // Two servers can welcome shared Sticks concurrently. Claim only the
  // snapshot we read, leaving any newer agent message intact.
  const [claimed] = await db.update(buddies).set({ pendingAgentSpeak: "" })
    .where(and(eq(buddies.id, buddy.id), eq(buddies.pendingAgentSpeak, buddy.pendingAgentSpeak)))
    .returning({ id: buddies.id });
  return claimed ? text : "";
}
