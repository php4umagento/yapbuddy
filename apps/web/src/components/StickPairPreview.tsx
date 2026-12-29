"use client";

import { useI18n } from "@/lib/i18n";
import { DeviceStick } from "./DeviceStick";

const noop = () => {};

type Props = {
  code: string;
  version?: string;
  /** After successful claim — pulse PTT + "press" caption. */
  waiting?: boolean;
  /** Stick appeared after pair — show success sticker. */
  paired?: boolean;
  linkLabel?: string;
  /** Board body to draw (deviceSetup pairPreview). */
  model?: "stick-s3" | "amoled-216";
};

/** Pairing code preview for the Devices and Flash pages. */
export function StickPairPreview({
  code,
  version = "…",
  waiting = false,
  paired = false,
  linkLabel = "HomeN***",
  model = "stick-s3",
}: Props) {
  const { t } = useI18n();
  const digits = code.slice(0, 12);
  if (model === "amoled-216") {
    return <AmoledPairPreview digits={digits} waiting={waiting} paired={paired} />;
  }
  return (
    <div className={`stick-pair-preview${paired ? " is-paired" : ""}`}>
      <DeviceStick
        face={paired ? "idle" : "offline"}
        animal={paired ? "cat" : null}
        gender="male"
        interactive={false}
        holding={false}
        onHoldStart={noop}
        onHoldEnd={noop}
        holdLabel=""
        linkLabel={linkLabel}
        linkState={paired || waiting ? "ok" : "wifi"}
        batteryLabel="+88%"
        version={version}
        caption={
          paired
            ? t("flash.chrome.holdToTalk")
            : waiting
              ? t("flash.chrome.pressToConfirm")
              : t("flash.chrome.devicesEnterCode")
        }
        setup={
          paired
            ? null
            : {
                title: waiting ? t("flash.chrome.pressButton") : t("flash.chrome.pleasePair"),
                detail: waiting ? t("flash.chrome.onTheStick") : t("flash.chrome.webApp"),
                pairCode: [digits.slice(0, 5), digits.slice(5)].join("\n"),
              }
        }
        usb="in"
        pttPulse={waiting && !paired}
      />
      {paired ? <span className="stick-paired-sticker">{t("flash.chrome.paired")}</span> : null}
    </div>
  );
}

/** Waveshare AMOLED 2.16: white body, three buttons on top; the right one (KEY3) talks and pairs. */
function AmoledPairPreview({
  digits,
  waiting,
  paired,
}: {
  digits: string;
  waiting: boolean;
  paired: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className={`stick-pair-preview${paired ? " is-paired" : ""}`}>
      <div className={`amoled-mock${waiting && !paired ? " is-btn-pulse" : ""}`} aria-hidden>
        <span className="amoled-mock-btns">
          <i />
          <i />
          <i className="is-key" />
        </span>
        <div className="amoled-mock-screen">
          {paired ? (
            <p className="stick-setup-brand">{t("flash.chrome.holdToTalk")}</p>
          ) : (
            <div className="stick-setup stick-setup-pair">
              <p className="stick-setup-detail">
                {waiting ? t("flash.chrome.pressButton") : t("flash.chrome.devicesEnterCode")}
              </p>
              <p className="stick-setup-code">{`${digits.slice(0, 5) || "_____"}\n${digits.slice(5) || "_____"}`}</p>
            </div>
          )}
        </div>
      </div>
      {paired ? <span className="stick-paired-sticker">{t("flash.chrome.paired")}</span> : null}
    </div>
  );
}
