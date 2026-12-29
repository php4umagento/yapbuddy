import { personaSchema, PROTOCOL_VERSION, type Persona } from "@yapbuddy/protocol";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { clients, deviceProfiles, privateAlerts } from "../db/schema.js";
import type { BillingService, UsageSnapshot } from "../services/billing.js";
import { characterFields, getCharacter } from "../services/characters.js";
import { playWavOnSession } from "../services/stickAudio.js";
import { sha256Hex } from "../util/id.js";
import { grammar, parseAlert } from "../services/alertCommands.js";
import { alertLine, changeAlert, claimAlert, dueAlerts, expireAlerts, markAnnounced, quotaOnly, receipt } from "../services/privateAlerts.js";
import { usageSpeech } from "../services/usageSpeech.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import { pickSpeak } from "../voice/speakLang.js";
import { pcm16MonoToWav, wavPcm16Payload } from "../voice/wav.js";
import { rateOk } from "../util/rateLimit.js";
import { confirmsForget, forgetLanguage, inConfirmationWindow, planForget } from "./forget.js";
import { captionChunks, captionMaxLenForUiTheme } from "./captions.js";
import { STICK_STALE_MS, type LiveSession, type SessionHub } from "./sessions.js";

type Profile = typeof deviceProfiles.$inferSelect;
type Context = {
  db: Db;
  live: LiveSession;
  hub: SessionHub;
  voice: VoicePipeline;
  billing: BillingService;
};

// Revalidate the active credential and privacy mode in a single snapshot
// immediately before adding the socket to the session hub.
export async function stickIdentity(db: Db, accountId: string, clientId: string, token: string) {
  const [row] = await db.select({
    clientId: clients.id, privacyEpoch: clients.privacyEpoch,
    profile: { id: deviceProfiles.id, tone: deviceProfiles.tone,
      characterId: deviceProfiles.characterId, timeZone: deviceProfiles.timeZone, consentedAt: deviceProfiles.consentedAt },
  }).from(clients).leftJoin(deviceProfiles, eq(clients.id, deviceProfiles.clientId))
    .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId),
      eq(clients.deviceTokenHash, sha256Hex(token)), eq(clients.status, "active")));
  return row;
}

export function privatePersona(profile: Pick<Profile, "id" | "tone" | "characterId" | "timeZone">) {
  return personaSchema.parse({
    ...characterFields(getCharacter(profile.characterId)),
    buddyId: profile.id, tone: profile.tone, proactivePerDay: 0,
    webSearchEnabled: false, onboardingStatus: "skipped",
    quietHours: { start: "21:00", end: "07:00", tz: profile.timeZone },
  });
}

export function disclosure(lang: string) {
  const notice = pickSpeak(lang, {
    en: "This Buddy uses cloud AI to process speech, including your answer, and saves recent chats for this device. The account owner can see usage but cannot read chats online. Anyone holding this device can ask about them.",
    pl: "Buddy przetwarza mowę, także tę odpowiedź, za pomocą AI w chmurze. Zachowuje ostatnie rozmowy dla tego urządzenia. Właściciel konta widzi zużycie, ale nie treść rozmów w panelu. Każdy z dostępem do urządzenia może o nie zapytać.",
    fr: "Buddy traite la voix, y compris ta réponse, avec une IA en ligne et conserve les échanges récents pour cet appareil. Le titulaire du compte voit la consommation mais ne peut pas lire les échanges en ligne. Toute personne ayant cet appareil peut poser des questions dessus.",
    es: "Buddy procesa tu voz, incluida tu respuesta, con IA en la nube y guarda las conversaciones recientes de este dispositivo. El titular de la cuenta ve el consumo pero no puede leerlas en línea. Cualquiera con el dispositivo puede preguntar por ellas.",
    hi: "बडी आपकी आवाज़ और इस जवाब को क्लाउड एआई से समझता है और इस डिवाइस की हाल की बातें सहेजता है। खाते का मालिक इस्तेमाल देख सकता है लेकिन ऑनलाइन बातें नहीं पढ़ सकता। डिवाइस रखने वाला कोई भी उनके बारे में पूछ सकता है।",
  });
  const instructions = pickSpeak(lang, {
    en: "If you're 17 or older and agree, hold the talk button and say: I agree.",
    pl: "Jeśli masz co najmniej 17 lat i wyrażasz zgodę, przytrzymaj przycisk rozmowy i powiedz: zgadzam się.",
    fr: "Si tu as au moins 17 ans et acceptes, maintiens le bouton de conversation et dis : je suis d'accord.",
    es: "Si tienes al menos 17 años y aceptas, mantén pulsado el botón para hablar y di: acepto.",
    hi: "अगर आप कम से कम 17 साल के हैं और सहमत हैं, तो बात करने वाला बटन दबाकर कहें: मैं सहमत हूँ।",
  });
  return { notice, instructions };
}

export function acceptsDisclosure(lang: string, text: string) {
  const phrase = pickSpeak(lang, {
    en: /^i agree$/, pl: /^zgadzam się$/, fr: /^je suis d['’]accord$/,
    es: /^acepto$/, hi: /^मैं सहमत (हूँ|हूं)$/,
  });
  return phrase.test(text.normalize().trim().toLowerCase().replace(/[.!।]+$/, "").trim());
}

// A re-pair rotates the profile ID. Never resolve a stale socket to another
// profile, even if the same client ID has been revived.
async function current({ db, live }: Context) {
  if (!live.independentProfileId || live.ws.readyState !== live.ws.OPEN) return;
  const [row] = await db.select({ profile: deviceProfiles, revision: sql<string>`device_profiles.xmin::text` }).from(deviceProfiles)
    .innerJoin(clients, eq(deviceProfiles.clientId, clients.id)).where(and(
      eq(clients.id, live.clientId), eq(clients.accountId, live.accountId),
      eq(clients.status, "active"), eq(clients.privacyEpoch, live.privacyEpoch!), eq(deviceProfiles.id, live.independentProfileId),
    ));
  if (!row) live.ws.close();
  return row && { ...row.profile, revision: row.revision };
}

async function play(ctx: Context, persona: Persona, text: string, wav?: Buffer, revision?: string) {
  const audio = wav ?? await ctx.voice.speakLine(persona, text);
  const { hub, live } = ctx;
  const latest = await current(ctx);
  if (!latest || (revision && latest.revision !== revision)) return false;
  hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "talking" });
  const lines = captionChunks(text, captionMaxLenForUiTheme(persona.uiTheme));
  lines.forEach((line, index) => hub.send(live, {
    v: PROTOCOL_VERSION, type: "caption.line", text: line, index, total: lines.length,
  }));
  const { durationMs } = await playWavOnSession(hub, live, audio);
  live.busyUntil = Date.now() + Math.min(2000, durationMs) + 300;
  return live.ws.readyState === live.ws.OPEN;
}

export async function askConsent(ctx: Context, persona: Persona) {
  ctx.live.disclosureSent = false;
  try {
    const { notice, instructions } = disclosure(persona.speakingLanguage);
    // Render the short response instruction on its own, then play both parts
    // in one PCM stream. Opening a second stream clears the device's audio queue.
    const [noticeWav, instructionWav] = await Promise.all([
      ctx.voice.speakScript(persona, notice),
      ctx.voice.speakScript(persona, instructions),
    ]);
    const body = wavPcm16Payload(noticeWav);
    const tail = wavPcm16Payload(instructionWav);
    if (!body.pcm.length || !tail.pcm.length || body.sampleRate !== tail.sampleRate) return;
    const pause = Buffer.alloc(Math.round(body.sampleRate * 0.2) * 2);
    const audio = pcm16MonoToWav(Buffer.concat([body.pcm, pause, tail.pcm, pause]), body.sampleRate);
    ctx.live.disclosureSent = await play(ctx, persona, `${notice} ${instructions}`, audio);
  } finally {
    // A failed disclosure cannot leave a silent session accepting microphone input.
    if (!ctx.live.disclosureSent) ctx.live.ws.close();
  }
}

// Keep only indices and a row version on the originating connection. No text
// survives in pending state. A reconnect, changed history or re-pair invalidates it.
const pending = new WeakMap<LiveSession, {
  id: string; revision: string; readyAt: number; removeIndices: number[];
}>();

export async function privateTurn(ctx: Context, audio: Buffer, usage: UsageSnapshot) {
  const { live, voice, db, billing } = ctx;
  const previous = pending.get(live);
  pending.delete(live);
  const request = previous && performance.now() - previous.readyAt <= 60_000 ? previous : undefined;
  // Only quota blocks permit processing a privacy command. Subscription,
  // legal and account restrictions still stop before transcription.
  if (!usage.allowed && !quotaOnly(usage)) {
    return usage;
  }
  const profile = await current(ctx);
  if (!profile) return;
  // Bound transcription costs across reconnects, reserving a reply for each prompt.
  if (!usage.allowed && (!profile.consentedAt ||
      (!request && !rateOk("private_quota_commands", live.clientId, 24, 60_000)))) return usage;
  const persona = privatePersona(profile);
  const lang = persona.speakingLanguage;
  if (!profile.consentedAt && !live.disclosureSent) return askConsent(ctx, persona);
  const text = (await voice.transcribe(audio, lang)).trim();
  const latest = await current(ctx);
  if (!latest) return;
  if (!profile.consentedAt) {
    if (!acceptsDisclosure(lang, text)) return askConsent(ctx, persona);
    await db.update(deviceProfiles).set({ consentedAt: new Date() }).where(eq(deviceProfiles.id, profile.id));
    await play(ctx, persona, pickSpeak(lang, {
      en: "Thanks. We can talk now.", pl: "Dziękuję. Możemy teraz rozmawiać.",
      fr: "Merci. On peut parler maintenant.", es: "Gracias. Ya podemos hablar.",
      hi: "धन्यवाद। अब हम बात कर सकते हैं।",
    }));
    return;
  }
  const copy = forgetLanguage(lang);
  const confirmed = confirmsForget(lang, text);
  if (confirmed || request) {
    let deleted = false;
    if (request && confirmed && request.id === profile.id && request.revision === profile.revision &&
        inConfirmationWindow(request.readyAt, live.privateHoldAt, performance.now())) {
      // Compare and swap against the exact row the spoken question referred to.
      const updated = await db.update(deviceProfiles).set({
        history: profile.history.filter((_, i) => !request.removeIndices.includes(i)),
      }).where(and(eq(deviceProfiles.id, request.id),
        sql`xmin::text = ${request.revision}`,
        sql`EXISTS (SELECT 1 FROM clients WHERE id = ${live.clientId}
          AND account_id = ${live.accountId} AND status = 'active')`,
      )).returning({ id: deviceProfiles.id });
      deleted = updated.length === 1;
    }
    await play(ctx, persona, deleted ? copy.done : copy.cancelled);
    return;
  }
  const plan = planForget(lang, text, profile.history);
  if (plan) {
    if (await play(ctx, persona, plan.prompt) && plan.removeIndices) {
      pending.set(live, { id: profile.id, revision: profile.revision,
        readyAt: performance.now(), removeIndices: plan.removeIndices });
    }
    return;
  }
  if (!text || profile.revision !== latest.revision) return;
  const command = parseAlert(text, lang, profile.timeZone);
  if (command) {
    if (!usage.allowed && !["read", "dismiss", "cancel"].includes(command.action)) return usage;
    if (command.action === "set" && command.note && !await voice.allowReminder(command.note)) {
      await play(ctx, persona, grammar(lang).help);
      return;
    }
    // Synthesize before writing so provider failures cannot create paid alerts.
    const line = receipt(persona, command);
    const confirmation = line && await voice.speakScript(persona, line);
    if (live.ws.readyState !== live.ws.OPEN) return;
    const result = await changeAlert(db, billing, live.accountId, live.clientId, persona, command, profile.revision);
    if (!result) return;
    if ("blocked" in result) return billing.assertCanTalk(live.accountId, live.clientId);
    const wav = confirmation && result.line === line ? confirmation : await voice.speakScript(persona, result.line);
    const delivered = await play(ctx, persona, result.line, wav, profile.revision);
    if (delivered && result.readId) {
      await db.delete(privateAlerts).where(and(eq(privateAlerts.profileId, profile.id),
        eq(privateAlerts.id, result.readId)));
    }
    return;
  }
  if (!usage.allowed) return usage;
  const hold = await billing.reserveTurn(live.accountId, [live]);
  if (!hold.usage.allowed) return hold.usage;
  try {
    // No account brain, shared memory, agent callbacks, ledger, IR or turn logs.
    const balance = billing.meteringEnabled() && usageSpeech(text, lang, usage);
    const result = balance ? { replyText: balance, audio: undefined }
      : await voice.runText({ text, persona, history: profile.history.slice(-12) });
    if (!await play(ctx, persona, result.replyText, result.audio, profile.revision)) return;
    await hold.finish();
    if (balance) return;
    const pair = JSON.stringify([{ role: "user", content: text }, { role: "assistant", content: result.replyText }]);
    // Skip stale writes if another session erased history during playback.
    await db.update(deviceProfiles).set({
      history: sql`jsonb_path_query_array(${deviceProfiles.history} || ${pair}::jsonb, '$[last - 11 to last]')`,
    }).where(and(eq(deviceProfiles.id, profile.id), sql`xmin::text = ${profile.revision}`));
  } finally {
    await hold.release();
  }
}

// Queue notifications only on the authenticated profile's socket. Never send
// the note unsolicited or enqueue it for a shared device or account agent.
export async function deliverPrivateAlerts(deps: Omit<Context, "live">, now = new Date()) {
  const { db, hub, voice, billing } = deps;
  if (!billing.meteringEnabled()) return;
  await expireAlerts(db, now);
  const connected = new Map<string, LiveSession>();
  for (const live of hub.allSessions()) {
    if (live.independentProfileId && live.disclosureSent && live.ws.readyState === live.ws.OPEN &&
        live.lastSeenAt && +now - live.lastSeenAt < STICK_STALE_MS) {
      connected.set(live.independentProfileId, live);
    }
  }
  if (!connected.size) return;
  const work: Promise<void>[] = [];
  for (const row of await dueAlerts(db, now, [...connected.keys()])) {
    const live = connected.get(row.profileId);
    if (!live || live.turnInProgress || live.pcmStreamOpen || live.privateAnnouncement ||
        (live.privateUpdate?.until ?? 0) > +now || (live.busyUntil ?? 0) > +now) continue;
    const prompt = pending.get(live);
    if (prompt && performance.now() - prompt.readyAt < 60_000) continue;
    connected.delete(row.profileId);
    const ctx = { ...deps, live };
    const notify = async () => {
      const profile = await current(ctx);
      if (!profile?.consentedAt) return;
      const usage = await billing.assertCanTalk(live.accountId, live.clientId);
      if (!usage.allowed && !quotaOnly(usage)) return;
      if (!await claimAlert(db, row, now)) return;
      const persona = privatePersona(profile);
      const line = alertLine(persona.speakingLanguage, row.kind);
      const audio = await voice.speakScript(persona, line);
      if (await play(ctx, persona, line, audio, profile.revision)) {
        hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
        await markAnnounced(db, row, now);
      }
    };
    live.privateAnnouncement = notify()
      .catch(() => { console.warn("private_alert_delivery_failed"); })
      .finally(() => { live.privateAnnouncement = undefined; });
    work.push(live.privateAnnouncement);
  }
  await Promise.all(work);
}
