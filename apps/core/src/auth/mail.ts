import nodemailer from "nodemailer";
import type { Env } from "@yapbuddy/config";
import type { UiLocale } from "@yapbuddy/protocol";
import { brandEmailHtml, escapeHtml } from "./mailBrand.js";

export function createMailer(env: Env) {
  if (!env.SMTP_HOST) return null;
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT ?? 1025,
    secure: false,
    connectionTimeout: 10000,
    socketTimeout: 15000,
    auth:
      env.SMTP_USER && env.SMTP_PASS
        ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
        : undefined,
  });
}

export function mailConfigured(env: Env): boolean {
  return Boolean(env.RESEND_API_KEY || env.SMTP_HOST);
}

export async function sendEmail(
  env: Env,
  opts: { to: string; subject: string; text: string; html: string },
): Promise<void> {
  if (env.RESEND_API_KEY) {
    const res = await fetch("https://api.resend.com/emails", {
      signal: AbortSignal.timeout(15000),
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.SMTP_FROM,
        to: [opts.to],
        subject: opts.subject,
        text: opts.text,
        html: opts.html,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`resend_email_${res.status}:${body.slice(0, 200)}`);
    }
    return;
  }

  const mailer = createMailer(env);
  if (!mailer) {
    console.log(
      JSON.stringify({
        msg: "email_dev_print",
        to: opts.to,
        subject: opts.subject,
        text: opts.text,
      }),
    );
    return;
  }
  await mailer.sendMail({
    from: env.SMTP_FROM,
    to: opts.to,
    subject: opts.subject,
    text: opts.text,
    html: opts.html,
  });
}

const SUPPORT_TOPICS = [
  "pairing",
  "wifi",
  "talk",
  "battery",
  "other",
] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

export function isSupportTopic(v: string): v is SupportTopic {
  return (SUPPORT_TOPICS as readonly string[]).includes(v);
}

/** Resolve ops inbox — SUPPORT_EMAIL, else first ADMIN_EMAILS, else null (log only). */
export function supportInbox(env: Env): string | null {
  if (env.SUPPORT_EMAIL) return env.SUPPORT_EMAIL;
  const admin = env.ADMIN_EMAILS?.split(",")
    .map((s) => s.trim())
    .find(Boolean);
  return admin ?? null;
}

export async function sendSupportReportEmail(
  env: Env,
  opts: {
    topic: SupportTopic;
    description: string;
    replyTo: string;
    accountEmail: string;
    accountId: string;
    deployMode: string;
    hardwareId: string | null;
    firmwareVersion: string | null;
    deviceModel: string | null;
    clientName: string | null;
    clientOnline: boolean | null;
    browser: string | null;
  },
): Promise<"sent" | "logged"> {
  const lines = [
    `Topic: ${opts.topic}`,
    `Reply-to: ${opts.replyTo}`,
    `Account: ${opts.accountEmail} (${opts.accountId})`,
    `Deploy: ${opts.deployMode}`,
    opts.hardwareId ? `Hardware: ${opts.hardwareId}` : "Hardware: (none)",
    opts.deviceModel ? `Model: ${opts.deviceModel}` : null,
    opts.firmwareVersion ? `Firmware: ${opts.firmwareVersion}` : "Firmware: (unknown)",
    opts.clientName ? `Stick name: ${opts.clientName}` : null,
    opts.clientOnline != null ? `Online: ${opts.clientOnline ? "yes" : "no"}` : null,
    opts.browser ? `Browser: ${opts.browser}` : null,
    "",
    opts.description,
  ].filter((x): x is string => x != null);

  const text = lines.join("\n");
  const subject = `[YapBuddy support] ${opts.topic} · ${opts.hardwareId ?? "no-stick"}`;
  const to = supportInbox(env);

  if (!to) {
    console.log(
      JSON.stringify({
        msg: "support_report_no_inbox",
        topic: opts.topic,
        accountId: opts.accountId,
        hardwareId: opts.hardwareId,
        text,
      }),
    );
    return "logged";
  }

  const wrap = "word-break:break-word;overflow-wrap:anywhere;";
  const rows = [
    ["Topic", opts.topic],
    ["Reply-to", opts.replyTo],
    ["Account", opts.accountEmail],
    ["Hardware", opts.hardwareId],
    ["Firmware", opts.firmwareVersion],
    ["Model", opts.deviceModel],
    ["Browser", opts.browser],
    ["Deploy", opts.deployMode],
  ].map(([label, value]) => `<tr>
      <th scope="row" width="68" style="padding:3px 8px 3px 0;text-align:left;vertical-align:top;">${label}</th>
      <td style="padding:3px 0;vertical-align:top;${wrap}">${escapeHtml(value ?? "-")}</td>
    </tr>`).join("");
  const bodyHtml = `<p style="margin:0 0 12px;white-space:pre-wrap;${wrap}">${escapeHtml(opts.description)}</p>
    <table width="100%" style="width:100%;table-layout:fixed;margin:16px 0 0;border-collapse:collapse;font-size:13px;color:#6b5e54;">
      ${rows}
    </table>`;

  await sendEmail(env, {
    to,
    subject,
    text,
    html: brandEmailHtml({
      title: "Support report",
      preheader: `${opts.topic} from ${opts.accountEmail}`,
      bodyHtml,
      footerNote: "YapBuddy in-app support form",
    }),
  });
  return "sent";
}

const NEW_ACCOUNT_LINE =
  "Welcome! This link creates your YapBuddy account. By signing up you confirmed you are 17 or older and accepted the Terms and Privacy Policy.";

export async function sendMagicLinkEmail(
  env: Env,
  opts: { to: string; url: string; isNew?: boolean },
): Promise<void> {
  await sendEmail(env, {
    to: opts.to,
    subject: "Sign in to YapBuddy",
    text: `${opts.isNew ? `${NEW_ACCOUNT_LINE}\n\n` : ""}Sign in to YapBuddy:\n${opts.url}\n\nThis link expires soon.`,
    html: brandEmailHtml({
      title: opts.isNew ? "Welcome to YapBuddy" : "Sign in to YapBuddy",
      preheader: opts.isNew ? "Confirm your email to finish creating your account" : "Your sign-in link for YapBuddy",
      bodyHtml: `${opts.isNew ? `<p style="margin:0 0 12px;">${escapeHtml(NEW_ACCOUNT_LINE)}</p>` : ""}<p style="margin:0 0 12px;">Tap the button to sign in. No password needed.</p>
        <p style="margin:0;color:#6b5e54;font-size:14px;">If you didn't ask for this, you can ignore the email.</p>`,
      cta: { href: opts.url, label: "Sign in to YapBuddy", fallbackLabel: "Use the plain sign-in link" },
      footerNote: "This link expires soon.",
    }),
  });
}

const WAITLIST_COPY: Record<
  UiLocale,
  {
    subject: string;
    general: string;
    greeting: string;
    thanks: (interest: string) => string;
    next: string;
    unsub: string;
    resub: string;
    resubTitle: string;
    resubHint: string;
    interests: Record<string, string>;
  }
> = {
  en: {
    subject: "You're on the YapBuddy list",
    general: "general",
    greeting: "Hi,",
    thanks: (interest) => `Thanks for signing up. You're on the YapBuddy list (${interest}).`,
    next: "We'll write when hosted accounts and Stick kits open.",
    unsub: "Unsubscribe",
    resub: "Rejoin the waitlist",
    resubTitle: "Confirm your return to the YapBuddy waitlist",
    resubHint: "Confirm to start receiving YapBuddy launch updates again.",
    interests: { stick: "Stick kit", hosted: "hosted account", selfhost: "self-hosting" },
  },
  pl: {
    subject: "Jesteś na liście YapBuddy",
    general: "ogólne",
    greeting: "Cześć,",
    thanks: (interest) => `Dzięki za zapis. Jesteś na liście YapBuddy (${interest}).`,
    next: "Dam znać, gdy udostępnimy konta w chmurze i zestawy Stick.",
    unsub: "Wypisz się",
    resub: "Wróć na listę",
    resubTitle: "Potwierdź powrót na listę YapBuddy",
    resubHint: "Potwierdź, aby znów otrzymywać wiadomości o premierze YapBuddy.",
    interests: { stick: "zestaw Stick", hosted: "konto w chmurze", selfhost: "własny serwer" },
  },
  fr: {
    subject: "Tu es sur la liste YapBuddy",
    general: "général",
    greeting: "Salut,",
    thanks: (interest) => `Merci pour ton inscription. Tu es sur la liste YapBuddy (${interest}).`,
    next: "On te préviendra quand les comptes hébergés et les kits Stick ouvriront.",
    unsub: "Se désinscrire",
    resub: "Rejoindre la liste d’attente",
    resubTitle: "Confirme ton retour sur la liste d’attente YapBuddy",
    resubHint: "Confirme ton retour pour recevoir à nouveau les nouvelles du lancement.",
    interests: { stick: "kit Stick", hosted: "compte hébergé", selfhost: "auto-hébergement" },
  },
  es: {
    subject: "Estás en la lista de YapBuddy",
    general: "general",
    greeting: "Hola,",
    thanks: (interest) => `Gracias por apuntarte. Estás en la lista de YapBuddy (${interest}).`,
    next: "Te avisaremos cuando abramos cuentas hospedadas y kits Stick.",
    unsub: "Darse de baja",
    resub: "Volver a la lista de espera",
    resubTitle: "Confirma tu regreso a la lista de espera de YapBuddy",
    resubHint: "Confirma tu regreso para volver a recibir noticias del lanzamiento.",
    interests: { stick: "kit Stick", hosted: "cuenta alojada", selfhost: "alojamiento propio" },
  },
  hi: {
    subject: "आप YapBuddy सूची में हैं",
    general: "सामान्य",
    greeting: "नमस्ते,",
    thanks: (interest) => `साइन अप के लिए धन्यवाद। आप YapBuddy सूची में हैं (${interest})।`,
    next: "होस्टेड अकाउंट और Stick किट खुलने पर बताएँगे।",
    unsub: "सदस्यता रद्द करें",
    resub: "सूची में फिर शामिल हों",
    resubTitle: "YapBuddy की प्रतीक्षा सूची में वापसी की पुष्टि करें",
    resubHint: "YapBuddy के लॉन्च की खबरें फिर पाने के लिए पुष्टि करें।",
    interests: { stick: "Stick किट", hosted: "होस्टेड अकाउंट", selfhost: "अपनी होस्टिंग" },
  },
};

export async function sendWaitlistConfirmEmail(
  env: Env,
  opts: {
    to: string;
    locale: UiLocale;
    interests: string[];
    unsubscribeUrl: string;
    resubscribeUrl?: string;
  },
): Promise<void> {
  const copy = WAITLIST_COPY[opts.locale] ?? WAITLIST_COPY.en;
  const interestLine = opts.interests.map(interest =>
    Object.hasOwn(copy.interests, interest) ? copy.interests[interest] : interest).join(", ") || copy.general;
  const unsub = opts.unsubscribeUrl;
  const resub = opts.resubscribeUrl;
  const title = resub ? copy.resubTitle : copy.subject;
  const paragraphs = resub
    ? [copy.greeting, copy.resubHint]
    : [copy.greeting, copy.thanks(interestLine), copy.next];
  const text = [
    ...paragraphs,
    ...(resub ? [`${copy.resub}: ${resub}`] : []),
    `${copy.unsub}: ${unsub}`,
    "YapBuddy",
  ].join("\n\n");
  await sendEmail(env, {
    to: opts.to,
    subject: title,
    text,
    html: brandEmailHtml({
      locale: opts.locale,
      title,
      preheader: resub ? copy.resubHint : copy.next,
      bodyHtml: paragraphs.map((paragraph, index) =>
        `<p style="margin:${index === paragraphs.length - 1 ? "0" : "0 0 12px"};">${escapeHtml(paragraph)}</p>`).join(""),
      cta: resub ? { href: resub, label: copy.resub } : undefined,
      footerLink: { href: unsub, label: copy.unsub },
    }),
  });
}

/** Best-effort Resend audience sync when RESEND_AUDIENCE_ID is set. */
export async function syncWaitlistToResend(
  env: Env,
  opts: { email: string; locale: string; interests: string[]; unsubscribed?: boolean },
): Promise<void> {
  if (!env.RESEND_API_KEY || !env.RESEND_AUDIENCE_ID) return;
  const res = await fetch(
    `https://api.resend.com/audiences/${env.RESEND_AUDIENCE_ID}/contacts`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: opts.email,
        unsubscribed: Boolean(opts.unsubscribed),
        firstName: opts.locale,
        lastName: opts.interests.join(",").slice(0, 40),
      }),
    },
  );
  if (res.status === 409) {
    const patch = await fetch(
      `https://api.resend.com/audiences/${env.RESEND_AUDIENCE_ID}/contacts/${encodeURIComponent(opts.email)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          unsubscribed: Boolean(opts.unsubscribed),
          firstName: opts.locale,
          lastName: opts.interests.join(",").slice(0, 40),
        }),
      },
    );
    if (!patch.ok) {
      const body = await patch.text().catch(() => "");
      console.warn(JSON.stringify({ msg: "resend_audience_patch_failed", status: patch.status, body: body.slice(0, 200) }));
    }
    return;
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.warn(JSON.stringify({ msg: "resend_audience_sync_failed", status: res.status, body: body.slice(0, 200) }));
  }
}
