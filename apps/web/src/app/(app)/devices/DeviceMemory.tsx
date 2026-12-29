"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { SPEAKING_LANGS, toneSchema, type Persona, type SpeakingLanguage, type Tone } from "@yapbuddy/protocol";
import { characterIdFromParts, stillSrc, type PickerAnimal, type PickerGender } from "@/components/CharacterPickerModal";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import styles from "./DeviceMemory.module.css";

type Choices = { timeZone: string; animal: PickerAnimal; gender: PickerGender; speakingLanguage: SpeakingLanguage; tone: Tone };
export type MemorySettings = { revision: string } & ({ mode: "shared" } | ({ mode: "independent" } & Choices));
const animals: PickerAnimal[] = ["cat", "dog", "fox", "panda", "caveman"];

function initial(settings: MemorySettings, persona: Persona | null): Choices {
  if (settings.mode === "independent") return settings;
  return {
    timeZone: persona?.quietHours?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    animal: animals.find(a => a === persona?.animal) ?? "cat",
    gender: persona?.gender === "female" ? "female" : "male",
    speakingLanguage: persona?.speakingLanguage ?? "en-GB", tone: persona?.tone ?? "kind",
  };
}

export function DeviceMemory({ clientId, settings, persona, refresh }: {
  clientId: string; settings: MemorySettings; persona: Persona | null; refresh: () => Promise<void>;
}) {
  const { t, locale } = useI18n();
  const group = useId();
  const [draft, setDraft] = useState<(Choices & Pick<MemorySettings, "mode" | "revision">) | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"stale" | "failure" | "plan" | "age" | null>(null);
  const [saved, setSaved] = useState(false);
  const independent = (draft ?? settings).mode === "independent";
  const erasing = settings.mode === "independent" && !independent;
  const stale = draft && draft.revision !== settings.revision;
  const active = draft ?? { ...initial(settings, persona), revision: settings.revision, mode: settings.mode };
  function change(patch: Partial<Choices> & { mode?: MemorySettings["mode"] }) {
    setDraft({ ...active, ...patch });
    setConfirm(false);
    setSaved(false);
    setError(null);
  }
  const zones = new Set([active.timeZone, "UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])]);
  const languageNames = new Intl.DisplayNames(locale, { type: "language", languageDisplay: "standard" });
  const changed = draft && (draft.mode !== settings.mode || (settings.mode === "independent" &&
    (active.animal !== settings.animal || active.speakingLanguage !== settings.speakingLanguage ||
      active.gender !== settings.gender || active.tone !== settings.tone || active.timeZone !== settings.timeZone)));

  async function save() {
    if (!draft || !changed || stale || saving || (erasing && !confirm)) return;
    setSaving(true);
    setError(null);
    try {
      const payload = independent ? {
        mode: "independent", tone: active.tone, timeZone: active.timeZone,
        characterId: characterIdFromParts(active.animal, active.speakingLanguage, active.gender),
      } : { mode: "shared", confirmErase: confirm };
      await api(`/api/clients/${clientId}/memory`, {
        method: "PATCH", body: JSON.stringify({ ...payload, revision: draft.revision }),
      });
      await refresh();
      setDraft(null);
      setSaved(true);
    } catch (e) {
      const detail = String(e);
      setError(detail.includes("settings_changed") ? "stale" : detail.includes("age_attestation_required")
        ? "age" : detail.includes("subscription_required") ? "plan" : "failure");
    } finally {
      setSaving(false);
    }
  }

  return <form className={styles.panel} onSubmit={e => { e.preventDefault(); void save(); }}>
    <fieldset disabled={saving}>
      <legend>{t("deviceMemory.title")}</legend>
      <div className={styles.modes}>
        {(["shared", "independent"] as const).map(mode => (
          <label key={mode} className="choice-card">
            <input type="radio" name={group} value={mode} checked={(draft ?? settings).mode === mode}
              onChange={() => change({ mode })} />
            {t(`deviceMemory.${mode}`)}
          </label>
        ))}
      </div>
      <p className="muted">{t(independent ? "deviceMemory.separate" : "deviceMemory.account")}{" "}
        {!independent && !erasing && <Link href="/account?tab=buddy">{t("devices.buddySettings")}</Link>}
      </p>
      {independent && <>
        {settings.mode === "shared" && <p>{t("deviceMemory.fresh")}</p>}
        <fieldset className={styles.picker}>
          <legend>{t("deviceMemory.character")}</legend>
          <div className={styles.animals}>
            {animals.map(animal => <label key={animal} className="choice-card choice-portrait">
              <input type="radio" name={group + "-animal"} value={animal} checked={active.animal === animal}
                onChange={() => change({ animal })} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" width="48" height="64" src={stillSrc(animal, active.gender)} />
              {t(`deviceMemory.${animal}`)}
            </label>)}
          </div>
        </fieldset>
        <div className={styles.options}>
          <label>{t("persona.language")}
            <select value={active.speakingLanguage} onChange={e => change({ speakingLanguage: e.target.value as SpeakingLanguage })}>
              {SPEAKING_LANGS.map(lang => <option key={lang} value={lang}>{languageNames.of(lang)}</option>)}
            </select>
          </label>
          <label>{t("persona.gender")}
            <select value={active.gender} onChange={e => change({ gender: e.target.value as PickerGender })}>
              <option value="male">{t("persona.genderMale")}</option>
              <option value="female">{t("persona.genderFemale")}</option>
            </select>
          </label>
          <label>{t("account.quietTz")}
            <select value={active.timeZone} onChange={e => change({ timeZone: e.target.value })}>
              {[...zones].sort().map(zone => <option key={zone} value={zone}>{zone}</option>)}
            </select>
          </label>
          <label>{t("persona.tone")}
            <select value={active.tone} onChange={e => change({ tone: e.target.value as Tone })}>
              {toneSchema.options.map(tone => <option key={tone} value={tone}>{t(`tone.${tone}`)}</option>)}
            </select>
          </label>
        </div>
      </>}
      {erasing && <div className={styles.warning}>
        <strong>{t("deviceMemory.erase")}</strong>
        <label><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} />
          {t("deviceMemory.confirm")}</label>
      </div>}
      {(stale || error) && !saving && <p role="alert">{t(`deviceMemory.${stale ? "stale" : error!}`)}</p>}
      {saved && <p role="status">{t("deviceMemory.saved")}</p>}
      {draft && <div className={styles.actions}>
        <button type="submit" disabled={!changed || Boolean(stale) || (erasing && !confirm)}>
          {saving ? "…" : t(erasing ? "deviceMemory.eraseSave" : "deviceMemory.save")}
        </button>
        <button type="button" className="btn-secondary" onClick={() => {
          setDraft(null); setConfirm(false); setError(null);
        }}>{t("persona.pickCancel")}</button>
      </div>}
    </fieldset>
  </form>;
}
