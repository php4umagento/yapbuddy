"use client";

import type { ReactNode } from "react";
import type { Locale } from "@yapbuddy/i18n";
import { useI18n } from "@/lib/i18n";
import { BuddyFace, type Animal, type FaceState, type Gender } from "./BuddyFace";

type LinkState = "ok" | "wifi" | "down";

/** Offline / flash-setup center band (mirrors firmware drawCenter when !wsOk / unpaired). */
export type StickSetupScreen = {
  title: string;
  detail?: string;
  /** Full pair code or partial typed digits (Devices live preview). */
  pairCode?: string;
  hardwareId?: string;
  /** Show 6 digit slots (empty = underscore). */
  pairSlots?: boolean;
  /** SoftAP portal (firmware WIFI: QR + YapBuddy-XXXX / pw / IP). */
  portal?: { apName: string; pass: string; ip?: string };
};

type Props = {
  face: FaceState;
  animal?: Animal | null;
  gender?: Gender | null;
  /** Speaking language for the character label (matches Stick). */
  lang?: Locale;
  caption: string;
  hint?: string;
  /** Left status tag — Stick shows short SSID; web uses "Web". */
  linkLabel?: string;
  linkState?: LinkState;
  batteryPct?: number | null;
  /** Override status-bar battery text (e.g. "+92%" while USB charging). */
  batteryLabel?: string;
  /** Firmware / client version footer (Stick shows AIBUDDY_FW_VERSION). */
  version?: string;
  /** Setup / pair chrome instead of buddy face (flash page, unpaired Stick). */
  setup?: StickSetupScreen | null;
  /** USB cable visual: in = plugged into bottom USB-C. */
  usb?: "in" | "out";
  /** Staggered screen boot (flash step 1). */
  boot?: boolean;
  /** Pulse PTT twice (after pair claim). */
  pttPulse?: boolean;
  /** USB activity blink near the port. */
  usbBusy?: boolean;
  holding: boolean;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  holdLabel: string;
  /** Marketing mock — show the PTT, don't capture presses. */
  interactive?: boolean;
  children?: ReactNode;
};

/** Same spelling rules as firmware `characterLabel()`. */
function characterLabel(animal: Animal, gender: Gender, lang: Locale): string {
  if (lang === "fr") {
    const a =
      animal === "fox"
        ? "RENARD"
        : animal === "cat"
          ? "CHAT"
          : animal === "dog"
            ? "CHIEN"
            : animal === "panda"
              ? "PANDA"
              : animal === "caveman"
                ? "CAVERNICOLE"
                : animal === "frog"
                  ? "GRENOUILLE"
                  : "ROBOT";
    return `${a}${gender === "female" ? " FEMELLE FR" : " MÂLE FR"}`;
  }
  if (lang === "pl") {
    const a =
      animal === "fox"
        ? "LIS"
        : animal === "cat"
          ? "KOT"
          : animal === "dog"
            ? "PIES"
            : animal === "panda"
              ? "PANDA"
              : animal === "caveman"
                ? "JASKINIOWIEC"
                : animal === "frog"
                  ? "ŻABA"
                  : "ROBOT";
    return `${a}${gender === "female" ? " SAMICA PL" : " SAMIEC PL"}`;
  }
  if (lang === "es") {
    const a =
      animal === "fox"
        ? "ZORRO"
        : animal === "cat"
          ? "GATO"
          : animal === "dog"
            ? "PERRO"
            : animal === "panda"
              ? "PANDA"
              : animal === "caveman"
                ? "CAVERNÍCOLA"
                : animal === "frog"
                  ? "RANA"
                  : "ROBOT";
    return `${a}${gender === "female" ? " HEMBRA ES" : " MACHO ES"}`;
  }
  if (lang === "hi") {
    const a =
      animal === "fox"
        ? "LOMRI"
        : animal === "cat"
          ? "BILLI"
          : animal === "dog"
            ? "KUTTA"
            : animal === "panda"
              ? "PANDA"
              : animal === "caveman"
                ? "GUFMANAV"
                : animal === "frog"
                  ? "MEDHAK"
                  : "ROBOT";
    return `${a}${gender === "female" ? " NARI HI" : " PURUSH HI"}`;
  }
  return `${animal} ${gender} ${lang}`.toUpperCase();
}

function chipLabel(face: FaceState, lang: Locale): string | null {
  if (face === "listening") {
    return lang === "pl"
      ? "Słucham"
      : lang === "fr"
        ? "J'écoute"
        : lang === "es"
          ? "Escucho"
          : lang === "hi"
            ? "सुन रहा"
            : "Listening";
  }
  if (face === "thinking" || face === "tool") {
    if (face === "tool") return "…";
    return lang === "pl"
      ? "Myślę…"
      : lang === "fr"
        ? "Je réfléchis…"
        : lang === "es"
          ? "Pensando…"
          : lang === "hi"
            ? "सोच रहा…"
            : "Thinking…";
  }
  if (face === "sleeping") return "zZz";
  if (face === "offline") return "offline";
  if (face === "happy") return "!";
  if (face === "sad") return "…";
  return null;
}

export function DeviceStick({
  face,
  animal,
  gender,
  lang = "en",
  caption,
  hint,
  linkLabel = "Web",
  linkState = "ok",
  batteryPct = null,
  batteryLabel,
  version = "web",
  setup = null,
  usb = "out",
  boot = false,
  pttPulse = false,
  usbBusy = false,
  holding,
  onHoldStart,
  onHoldEnd,
  holdLabel,
  interactive = true,
  children,
}: Props) {
  const { t } = useI18n();
  const showFace =
    !setup &&
    Boolean(animal) &&
    (face === "idle" ||
      face === "talking" ||
      face === "error" ||
      face === "listening" ||
      face === "thinking" ||
      face === "tool" ||
      face === "sleeping" ||
      face === "offline" ||
      face === "happy" ||
      face === "sad");

  const chip = !setup ? chipLabel(face, lang) : null;
  const showWave = !setup && face === "listening";

  const batt =
    batteryLabel ??
    (batteryPct == null ? null : `${Math.max(0, Math.min(100, Math.round(batteryPct)))}%`);
  const battCharging = Boolean(
    batteryLabel?.startsWith("+") || batteryLabel === "+full" || (usb === "in" && !batteryLabel),
  );

  const pairDigits = setup?.pairSlots
    ? Array.from({ length: 6 }, (_, i) => setup.pairCode?.[i] ?? "")
    : null;

  return (
    <div className="stick-wrap">
      <div
        className={`stick${holding ? " holding" : ""}${pttPulse ? " is-ptt-pulse" : ""}`}
        data-face={face}
        data-usb={usb}
        data-boot={boot ? "1" : undefined}
      >
        <div className={`stick-bezel${boot ? " is-booting" : ""}`}>
          <div className="stick-screen" data-state={setup ? "setup" : face}>
            <div className="stick-sbar stick-boot-layer" style={{ ["--boot-i" as string]: 0 }}>
              <span
                className={`stick-link stick-link-${linkState}${linkState === "wifi" ? " is-searching" : ""}`}
              >
                {linkLabel}
              </span>
              <span className={`stick-batt${battCharging || usb === "in" ? " is-charging" : ""}`}>
                {batt ?? (usb === "in" ? "+92%" : "-")}
              </span>
            </div>

            <div className="stick-center stick-boot-layer" style={{ ["--boot-i" as string]: 1 }}>
              {setup ? (
                setup.portal ? (
                  <div className="stick-setup stick-setup-portal">
                    <div className="stick-portal-qr" aria-hidden />
                    <p className="stick-setup-detail stick-portal-ap">{setup.portal.apName}</p>
                    <p className="stick-setup-code stick-portal-pw">
                      {t("flash.chrome.pwPrefix")}
                      {setup.portal.pass}
                    </p>
                    <p className="stick-setup-hw">{setup.portal.ip ?? "192.168.4.1"}</p>
                  </div>
                ) : setup.pairCode != null || setup.pairSlots ? (
                  <div className="stick-setup stick-setup-pair">
                    <p className="stick-setup-brand">YapBuddy</p>
                    <p className="stick-setup-detail">{setup.title}</p>
                    {setup.detail ? <p className="stick-setup-detail">{setup.detail}</p> : null}
                    {pairDigits ? (
                      <p className="stick-setup-code stick-setup-slots" aria-label={setup.pairCode || "pair code"}>
                        {pairDigits.map((d, i) => (
                          <span key={i} className={`stick-digit${d ? " is-on" : ""}`}>
                            {d || "_"}
                          </span>
                        ))}
                      </p>
                    ) : (
                      <p className="stick-setup-code">{setup.pairCode}</p>
                    )}
                    {setup.hardwareId ? (
                      <p className="stick-setup-hw">{setup.hardwareId}</p>
                    ) : null}
                  </div>
                ) : (
                  <div className="stick-setup">
                    <p className="stick-setup-title">{setup.title}</p>
                    {setup.detail ? <p className="stick-setup-detail">{setup.detail}</p> : null}
                  </div>
                )
              ) : animal && showFace ? (
                <>
                  <div className="stick-face-slot">
                    <BuddyFace
                      state={face === "error" ? "idle" : face}
                      animal={animal}
                      gender={gender ?? "male"}
                      mode="stick"
                    />
                    {showWave ? <div className="stick-listen-wave" aria-hidden /> : null}
                    {chip && face !== "idle" && face !== "talking" ? (
                      <span
                        className={`stick-face-chip${
                          face === "listening"
                            ? " is-listen"
                            : face === "thinking" || face === "tool"
                              ? " is-think"
                              : " is-sleep"
                        }`}
                      >
                        {chip}
                      </span>
                    ) : null}
                  </div>
                  <p className="stick-char-label">
                    {characterLabel(animal, gender ?? "male", lang)}
                  </p>
                </>
              ) : (
                <div className="buddy-portrait buddy-portrait-pending" aria-hidden />
              )}
            </div>

            <div
              className="stick-panel stick-boot-layer"
              style={{ ["--boot-i" as string]: 2 }}
              aria-live="polite"
            >
              {caption ? (
                <p key={caption} className="stick-caption stick-caption-scroll">
                  {caption}
                </p>
              ) : (
                <p className="stick-hint">{hint}</p>
              )}
              <p className="stick-fw">{version}</p>
            </div>
          </div>
        </div>

        <span className="stick-usb-port" aria-hidden />
        <span className={`stick-usb-cable${usb === "in" ? " is-in" : ""}`} aria-hidden />
        {usbBusy ? <span className="stick-usb-busy" aria-hidden /> : null}

        {interactive ? (
          <button
            type="button"
            className={`stick-ptt ${holding ? "active" : ""}`}
            aria-label={holdLabel}
            aria-pressed={holding}
            onMouseDown={onHoldStart}
            onMouseUp={onHoldEnd}
            onMouseLeave={() => holding && onHoldEnd()}
            onTouchStart={(e) => {
              e.preventDefault();
              onHoldStart();
            }}
            onTouchEnd={(e) => {
              e.preventDefault();
              onHoldEnd();
            }}
            onKeyDown={(e) => {
              if (e.key !== " " && e.key !== "Enter") return;
              e.preventDefault();
              if (!e.repeat) onHoldStart();
            }}
            onKeyUp={(e) => {
              if (e.key !== " " && e.key !== "Enter") return;
              e.preventDefault();
              onHoldEnd();
            }}
            onBlur={() => {
              if (holding) onHoldEnd();
            }}
          />
        ) : (
          <span className={`stick-ptt ${holding ? "active" : ""}`} aria-hidden />
        )}
      </div>
      {children}
    </div>
  );
}
