import { randomUUID } from "node:crypto";
import { intlLocale, type Persona } from "@yapbuddy/protocol";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts, clients, deviceProfiles, privateAlerts as alerts } from "../db/schema.js";
import { pickSpeak } from "../voice/speakLang.js";
import type { BillingService, UsageSnapshot } from "./billing.js";
import { grammar, type AlertCommand } from "./alertCommands.js";

const minute = 60_000;
export function quotaOnly(usage: UsageSnapshot) {
  return ["quota_daily", "quota_exhausted", "device_limit"].includes(usage.blockReason ?? "");
}

export function alertLine(lang: string, kind: "alarm" | "reminder") {
  return kind === "alarm" ? pickSpeak(lang, {
    en: "It's time. Your alarm is going off. Say dismiss alarm to stop it.",
    pl: "Czas minął. Dzwoni budzik. Powiedz wyłącz budzik.",
    fr: "C'est l'heure. Ton alarme sonne. Dis arrête l'alarme.",
    es: "Es la hora. Suena tu alarma. Di apaga la alarma.",
    hi: "समय हो गया। अलार्म बज रहा है। कहें अलार्म बंद करो।",
  }) : pickSpeak(lang, {
    en: "You have a reminder. Say read my reminder or dismiss reminder.",
    pl: "Masz przypomnienie. Powiedz odczytaj przypomnienie albo wyłącz przypomnienie.",
    fr: "Tu as un rappel. Dis lis mon rappel ou arrête le rappel.",
    es: "Tienes un recordatorio. Di lee mi recordatorio o apaga el recordatorio.",
    hi: "एक रिमाइंडर है। कहें रिमाइंडर पढ़ो या रिमाइंडर बंद करो।",
  });
}

function removedLine(lang: string) {
  return pickSpeak(lang, {
    en: "That alert is off.", pl: "Powiadomienie wyłączone.", fr: "Alerte désactivée.",
    es: "Aviso desactivado.", hi: "सूचना बंद कर दी है।",
  });
}

export function receipt(persona: Persona, cmd: AlertCommand) {
  if (cmd.action === "cancel") return removedLine(persona.speakingLanguage);
  if (cmd.action === "set" || cmd.action === "move") return savedLine(persona, cmd);
}

function savedLine(persona: Persona, cmd: Extract<AlertCommand, { action: "set" | "move" }>) {
  const lang = persona.speakingLanguage;
  const g = grammar(lang);
  const when = new Intl.DateTimeFormat(intlLocale(lang), {
    timeZone: persona.quietHours.tz, weekday: "long", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(cmd.due);
  const kind = g[cmd.kind];
  return pickSpeak(lang, {
    en: `Your ${kind} is set for ${when}.`, pl: `Ustawiono ${kind} na ${when}.`,
    fr: `C'est enregistré. Prochaine échéance, ${when}.`, es: `Listo. Próximo aviso, ${when}.`,
    hi: `${kind} सेट हो गया। ${when}।`,
  });
}

type Result = { line: string; readId?: string } | { blocked: true } | null;

// Keep quota checks, the write and the charge in one transaction. Never include
// scheduled text in the shared ledger, logs or the conversation history.
export async function changeAlert(db: Db, billing: BillingService, accountId: string,
  clientId: string, persona: Persona, cmd: AlertCommand, revision: string, now = new Date()): Promise<Result> {
  const profileId = persona.buddyId;
  const lang = persona.speakingLanguage;
  const none = pickSpeak(lang, {
    en: "I couldn't find a matching alert.", pl: "Nie ma takiego powiadomienia.",
    fr: "Aucune alerte correspondante.", es: "No encontré ese aviso.", hi: "ऐसी कोई सूचना नहीं मिली।",
  });
  const removed = removedLine(lang);
  return db.transaction(async tx => {
    await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
    const [profile] = await tx.select({ id: deviceProfiles.id }).from(deviceProfiles)
      .innerJoin(clients, eq(clients.id, deviceProfiles.clientId)).where(and(
        eq(clients.id, clientId), eq(clients.accountId, accountId), eq(clients.status, "active"),
        eq(deviceProfiles.id, profileId), sql`device_profiles.xmin::text = ${revision}`, isNotNull(deviceProfiles.consentedAt),
      )).for("update");
    if (!profile) return null;
    const meter = billing.withDb(tx);
    const usage = await meter.assertCanTalk(accountId, clientId);
    if (!usage.allowed && !quotaOnly(usage)) return { blocked: true };
    const scope = and(eq(alerts.profileId, profileId), eq(alerts.kind, cmd.kind));
    if (cmd.action === "dismiss" || cmd.action === "read" || cmd.action === "cancel") {
      const [due] = await tx.select().from(alerts).where(and(scope, lte(alerts.dueAt, now)))
        .orderBy(asc(alerts.dueAt)).limit(1).for("update");
      if (due) {
        if (cmd.action === "read") return { line: due.note, readId: due.id };
        await tx.delete(alerts).where(eq(alerts.id, due.id));
        return { line: removed };
      }
      if (cmd.action !== "cancel") return { line: none };
    }
    if (!usage.allowed) return { blocked: true };
    if (cmd.action === "invalid") return { line: grammar(lang).help };
    let line = removed;
    if (cmd.action === "set") {
      await tx.insert(alerts).values({
        id: randomUUID(), profileId, kind: cmd.kind, dueAt: cmd.due, nextAttemptAt: cmd.due, note: cmd.note,
      });
      line = savedLine(persona, cmd);
    } else {
      const [next] = await tx.select({ id: alerts.id }).from(alerts)
        .where(and(scope, gt(alerts.dueAt, now))).orderBy(asc(alerts.dueAt)).limit(1).for("update");
      if (!next) return { line: none };
      if (cmd.action === "move") {
        await tx.update(alerts).set({ dueAt: cmd.due, nextAttemptAt: cmd.due }).where(eq(alerts.id, next.id));
        line = savedLine(persona, cmd);
      } else {
        await tx.delete(alerts).where(eq(alerts.id, next.id));
      }
    }
    await meter.consumeTurn(accountId, clientId);
    return { line };
  });
}

// Expire missed alarms after ten minutes. Retain unread reminders for one
// day past their due time so an offline Stick can catch up after reconnect.
export async function expireAlerts(db: Db, now: Date) {
  await db.delete(alerts).where(or(
    and(eq(alerts.kind, "alarm"), lt(alerts.dueAt, new Date(+now - 10 * minute))),
    lt(alerts.dueAt, new Date(+now - 1440 * minute)),
  ));
}

export async function dueAlerts(db: Db, now: Date, profiles: string[]) {
  return db.select({ id: alerts.id, profileId: alerts.profileId, kind: alerts.kind,
    dueAt: alerts.dueAt, nextAttemptAt: alerts.nextAttemptAt })
    .from(alerts).where(and(inArray(alerts.profileId, profiles), isNull(alerts.announcedAt), lte(alerts.nextAttemptAt, now)))
    .orderBy(asc(alerts.dueAt));
}

export type Due = Awaited<ReturnType<typeof dueAlerts>>[number];

// Compare the prior attempt timestamp so concurrent pollers cannot both speak.
export async function claimAlert(db: Db, row: Due, now: Date) {
  const [claim] = await db.update(alerts).set({ nextAttemptAt: new Date(+now + minute) })
    .where(and(eq(alerts.id, row.id), eq(alerts.nextAttemptAt, row.nextAttemptAt),
      isNull(alerts.announcedAt))).returning({ id: alerts.id });
  return Boolean(claim);
}

export async function markAnnounced(db: Db, row: Due, now: Date) {
  // Repeat alarms at 30 second intervals for at most two minutes.
  const repeat = row.kind === "alarm" && +now - +row.dueAt < 90_000;
  await db.update(alerts).set({ announcedAt: repeat ? null : now,
    nextAttemptAt: new Date(+now + 30_000) }).where(eq(alerts.id, row.id));
}
