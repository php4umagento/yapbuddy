"use client";

import { useEffect, useId, useState } from "react";
import type { SpeakingLanguage } from "@yapbuddy/protocol";
import { SPEAKING_LANGS } from "@yapbuddy/protocol";
import { useI18n } from "@/lib/i18n";

export type PickerAnimal = "cat" | "dog" | "fox" | "panda" | "caveman";
export type PickerGender = "female" | "male";

type Props = {
  open: boolean;
  initialAnimal?: string | null;
  initialGender?: string | null;
  initialLang?: string | null;
  busy?: boolean;
  title?: string;
  onClose: () => void;
  onConfirm: (characterId: string) => void;
};

const ANIMALS: PickerAnimal[] = ["cat", "dog", "fox", "panda", "caveman"];

export function stillSrc(animal: PickerAnimal, gender: PickerGender): string {
  if (animal === "cat" && gender === "male") return "/characters/cat-idle.webp";
  if (animal === "fox" && gender === "female") return "/characters/fox-idle.webp";
  return `/characters/${animal}-${gender}-idle.webp`;
}

function langSlug(lang: SpeakingLanguage): string {
  return lang.toLowerCase().replace(/-/g, "_");
}

export function characterIdFromParts(
  animal: PickerAnimal,
  lang: SpeakingLanguage,
  gender: PickerGender,
): string {
  return `${animal}_${langSlug(lang)}_${gender}`;
}

function asAnimal(v: string | null | undefined): PickerAnimal {
  return ANIMALS.includes(v as PickerAnimal) ? (v as PickerAnimal) : "cat";
}

function asGender(v: string | null | undefined): PickerGender {
  return v === "female" ? "female" : "male";
}

function asLang(v: string | null | undefined): SpeakingLanguage {
  return (SPEAKING_LANGS as readonly string[]).includes(v ?? "")
    ? (v as SpeakingLanguage)
    : "en-GB";
}

export function CharacterPickerModal({
  open,
  initialAnimal,
  initialGender,
  initialLang,
  busy,
  title,
  onClose,
  onConfirm,
}: Props) {
  const { t } = useI18n();
  const titleId = useId();
  const [animal, setAnimal] = useState<PickerAnimal>(() => asAnimal(initialAnimal));
  const [gender, setGender] = useState<PickerGender>(() => asGender(initialGender));
  const [lang, setLang] = useState<SpeakingLanguage>(() => asLang(initialLang));

  useEffect(() => {
    if (!open) return;
    setAnimal(asAnimal(initialAnimal));
    setGender(asGender(initialGender));
    setLang(asLang(initialLang));
  }, [open, initialAnimal, initialGender, initialLang]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, busy, onClose]);

  if (!open) return null;

  const id = characterIdFromParts(animal, lang, gender);
  const portrait = stillSrc(animal, gender);
  const heading = title ?? t("persona.pickTitle");

  return (
    <div className="char-picker-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <div
        className="char-picker-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="char-picker-head">
          <div className="char-picker-head-copy">
            <p className="char-picker-eyebrow">{t("app.name")}</p>
            <h2 id={titleId}>{heading}</h2>
          </div>
          <button
            type="button"
            className="char-picker-close"
            onClick={onClose}
            disabled={busy}
            aria-label={t("persona.pickCancel")}
          >
            ×
          </button>
        </header>

        <div className="char-picker-body">
          <div className="char-picker-hero">
            <div className="char-picker-hero-frame">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={portrait} src={portrait} alt="" width={280} height={360} />
            </div>
            <div className="char-picker-hero-meta">
              <strong className="char-picker-hero-name">{animal}</strong>
              <span className="muted">
                {gender === "male" ? t("persona.genderMale") : t("persona.genderFemale")} · {lang}
              </span>
            </div>
          </div>

          <div className="char-picker-controls">
            <div className="char-picker-block">
              <p className="char-picker-label">{t("persona.pickAnimal")}</p>
              <div className="char-picker-animals" role="listbox" aria-label={t("persona.animal")}>
                {ANIMALS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    role="option"
                    aria-selected={animal === a}
                    className="char-picker-animal choice-card choice-portrait"
                    onClick={() => setAnimal(a)}
                    disabled={busy}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={stillSrc(a, gender)} alt="" width={72} height={96} />
                    <span>{a}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="char-picker-block">
              <p className="char-picker-label" id={`${titleId}-voice`}>
                {t("persona.gender")}
              </p>
              <div
                className="seg-tabs char-picker-voice"
                role="radiogroup"
                aria-labelledby={`${titleId}-voice`}
              >
                {(["male", "female"] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    role="radio"
                    aria-checked={gender === g}
                    className={gender === g ? "seg-tab is-active" : "seg-tab"}
                    disabled={busy}
                    onClick={() => setGender(g)}
                  >
                    {g === "male" ? t("persona.genderMale") : t("persona.genderFemale")}
                  </button>
                ))}
              </div>
            </div>

            <label className="char-picker-block char-picker-lang">
              <span className="char-picker-label">{t("persona.language")}</span>
              <select
                value={lang}
                disabled={busy}
                onChange={(e) => setLang(e.target.value as SpeakingLanguage)}
              >
                {SPEAKING_LANGS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <footer className="char-picker-foot">
          <code className="char-picker-id">{id}</code>
          <div className="char-picker-actions">
            <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
              {t("persona.pickCancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => onConfirm(id)}
            >
              {t("persona.pickConfirm")}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
