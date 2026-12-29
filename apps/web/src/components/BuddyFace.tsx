"use client";

import { useEffect, useRef, useState } from "react";

export type FaceState =
  | "idle"
  | "listening"
  | "thinking"
  | "talking"
  | "sleeping"
  | "error"
  | "tool"
  | "offline"
  | "happy"
  | "sad";
export type Animal =
  | "cat"
  | "dog"
  | "fox"
  | "frog"
  | "panda"
  | "robot"
  | "caveman";
export type Gender = "female" | "male";

type Props = {
  state: FaceState;
  animal?: Animal;
  gender?: Gender;
  /** Stick firmware uses idle/talk JPG stills — match that on the Talk mock. */
  mode?: "stick" | "rich";
};

type CharacterMedia = {
  still: string;
  talkStill: string;
  blink?: string;
  idle: string;
  talks: string[];
  /** No talk loops yet — idle/talk stills only (caveman / dog / panda). */
  stillsOnly?: boolean;
};

// Bust browser cache when loops are regenerated.
const V = "8";

type MediaKey = `${"cat" | "dog" | "fox" | "panda" | "caveman"}-${Gender}`;

function pack(prefix: string, blinkPrefix = prefix): CharacterMedia {
  return {
    still: `/characters/${prefix}-idle.webp`,
    talkStill: `/characters/${prefix}-talk.webp`,
    blink: `/characters/${blinkPrefix}-blink.webp`,
    idle: `/characters/${prefix}-idle.mp4?v=${V}`,
    talks: [
      `/characters/${prefix}-talking-a.mp4?v=${V}`,
      `/characters/${prefix}-talking-b.mp4?v=${V}`,
      `/characters/${prefix}-talking-c.mp4?v=${V}`,
    ],
  };
}

function packStills(prefix: string): CharacterMedia {
  return {
    still: `/characters/${prefix}-idle.webp`,
    talkStill: `/characters/${prefix}-talk.webp`,
    blink: `/characters/${prefix}-blink.webp`,
    idle: "",
    talks: [],
    stillsOnly: true,
  };
}

/** Existing unisex filenames map to the first shipped gender per animal. */
const MEDIA: Record<MediaKey, CharacterMedia> = {
  "cat-male": pack("cat"),
  "cat-female": pack("cat-female"),
  "fox-female": pack("fox"),
  "fox-male": pack("fox-male"),
  "caveman-male": packStills("caveman-male"),
  "caveman-female": packStills("caveman-female"),
  "dog-male": packStills("dog-male"),
  "dog-female": packStills("dog-female"),
  "panda-male": packStills("panda-male"),
  "panda-female": packStills("panda-female"),
};

function resolveMedia(animal: Animal, gender: Gender): CharacterMedia | undefined {
  if (
    animal !== "cat" &&
    animal !== "dog" &&
    animal !== "fox" &&
    animal !== "panda" &&
    animal !== "caveman"
  ) {
    return undefined;
  }
  return MEDIA[`${animal}-${gender}`];
}

/** Portrait face for catalog animals with stills; canvas fallback for frog/robot. */
export function BuddyFace({
  state,
  animal = "cat",
  gender = "male",
  mode = "rich",
}: Props) {
  const media = resolveMedia(animal, gender);
  if (media && (mode === "stick" || media.stillsOnly)) {
    return <StickStillFace state={state} media={media} animal={animal} gender={gender} />;
  }
  if (media) {
    return <VideoFace state={state} media={media} animal={animal} gender={gender} />;
  }
  return <CanvasFaceFallback state={state} animal={animal} />;
}

/** Matches Stick firmware: idle/talk stills, ~300ms mouth flap while talking, blink. */
function StickStillFace({
  state,
  media,
  animal,
  gender,
}: {
  state: FaceState;
  media: CharacterMedia;
  animal: Animal;
  gender: Gender;
}) {
  const talking = state === "talking" || state === "happy";
  const dim = state === "sad" || state === "sleeping" || state === "offline";
  const [mouthOpen, setMouthOpen] = useState(talking);
  const [blinking, setBlinking] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Firmware: talk pose flips ~300ms while FACE_TALK.
  useEffect(() => {
    if (!talking || reduced) {
      setMouthOpen(talking);
      return;
    }
    setMouthOpen(true);
    const id = window.setInterval(() => setMouthOpen((o) => !o), 300);
    return () => window.clearInterval(id);
  }, [talking, reduced]);

  // Firmware: blink ~120ms every 2.8–6.8s while idle/listen/think.
  useEffect(() => {
    if (reduced || talking || !media.blink) return;
    let timeout = 0;
    const schedule = () => {
      const wait = 2800 + Math.random() * 4000;
      timeout = window.setTimeout(() => {
        setBlinking(true);
        timeout = window.setTimeout(() => {
          setBlinking(false);
          schedule();
        }, 120);
      }, wait);
    };
    schedule();
    return () => window.clearTimeout(timeout);
  }, [reduced, talking, media.blink, state]);

  const src =
    blinking && media.blink ? media.blink : mouthOpen ? media.talkStill : media.still;

  return (
    <div
      className="buddy-portrait buddy-portrait-stick"
      data-animal={animal}
      data-gender={gender}
      data-face={state}
      aria-label={`Buddy face ${state}`}
      style={dim ? { filter: "brightness(0.72)" } : undefined}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="buddy-portrait-still" src={src} alt="" draggable={false} />
    </div>
  );
}

function pickNextTalk(len: number, current: number) {
  if (len <= 1) return 0;
  let next = current;
  while (next === current) {
    next = Math.floor(Math.random() * len);
  }
  return next;
}

/**
 * Stacked face loops:
 * still underneath for color lock; idle loop; several talk loops we switch between.
 */
function VideoFace({
  state,
  media,
  animal,
  gender,
}: {
  state: FaceState;
  media: CharacterMedia;
  animal: Animal;
  gender: Gender;
}) {
  const sleeping = state === "sleeping" || state === "offline" || state === "sad";
  const listening = state === "listening";
  const thinking = state === "thinking" || state === "error" || state === "tool";
  const talking = state === "talking" || state === "happy";
  const showIdleLoop = !talking && !sleeping;

  const [talkIndex, setTalkIndex] = useState(0);
  const idleRef = useRef<HTMLVideoElement>(null);
  const talkRefs = useRef<(HTMLVideoElement | null)[]>([]);

  // While talking, rotate talk clips so the mouth pattern changes.
  useEffect(() => {
    if (!talking || sleeping) return;
    setTalkIndex((i) => pickNextTalk(media.talks.length, i));
    const id = window.setInterval(() => {
      setTalkIndex((i) => pickNextTalk(media.talks.length, i));
    }, 900 + Math.random() * 500);
    return () => window.clearInterval(id);
  }, [talking, sleeping, media.talks.length]);

  useEffect(() => {
    const idle = idleRef.current;
    const talks = talkRefs.current;
    if (!idle) return;

    if (talking && !sleeping) {
      idle.pause();
      talks.forEach((el, i) => {
        if (!el) return;
        if (i === talkIndex) {
          try {
            el.currentTime = 0;
          } catch {
            /* ignore */
          }
          void el.play().catch(() => undefined);
        } else {
          el.pause();
        }
      });
    } else if (showIdleLoop) {
      talks.forEach((el) => el?.pause());
      void idle.play().catch(() => undefined);
    } else {
      idle.pause();
      talks.forEach((el) => el?.pause());
    }
  }, [talking, showIdleLoop, sleeping, talkIndex]);

  return (
    <div
      className={`buddy-portrait buddy-portrait-video ${sleeping ? "is-sleeping" : ""} ${thinking ? "is-thinking" : ""} ${listening ? "is-listening" : ""}`}
      data-animal={animal}
      data-gender={gender}
      data-face={state}
      aria-label={`Buddy face ${state}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="buddy-portrait-still" src={media.still} alt="" draggable={false} />

      <video
        ref={idleRef}
        className="buddy-portrait-vid"
        src={media.idle}
        muted
        playsInline
        loop
        preload="auto"
        autoPlay={showIdleLoop}
        aria-hidden={!showIdleLoop}
        style={{ opacity: showIdleLoop ? 1 : 0 }}
      />

      {media.talks.map((src, i) => (
        <video
          key={src}
          ref={(el) => {
            talkRefs.current[i] = el;
          }}
          className="buddy-portrait-vid"
          src={src}
          muted
          playsInline
          loop
          preload="auto"
          aria-hidden={!(talking && i === talkIndex)}
          style={{ opacity: talking && !sleeping && i === talkIndex ? 1 : 0 }}
        />
      ))}

      <span className="buddy-portrait-glow" aria-hidden />
      {listening ? (
        <span className="buddy-listen-rings" aria-hidden>
          <i />
          <i />
          <i />
        </span>
      ) : null}
      {thinking ? (
        <span className="buddy-think-dots" aria-hidden>
          <i />
          <i />
          <i />
        </span>
      ) : null}
      {sleeping ? (
        <span className="buddy-zzz" aria-hidden>
          z z
        </span>
      ) : null}
    </div>
  );
}

function CanvasFaceFallback({ state, animal }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    setReady(true);
    let raf = 0;
    const t0 = performance.now();
    const draw = (now: number) => {
      const t = (now - t0) / 1000;
      const s = stateRef.current;
      ctx.fillStyle = "#0a0c10";
      ctx.fillRect(0, 0, 240, 240);
      ctx.fillStyle = animal === "frog" ? "#5aad5a" : "#8a96a3";
      roundRect(ctx, 50, 50, 140, 140, 28);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.ellipse(95, 110, 14, 16, 0, 0, Math.PI * 2);
      ctx.ellipse(145, 110, 14, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#111";
      ctx.beginPath();
      ctx.arc(95, 112, 6, 0, Math.PI * 2);
      ctx.arc(145, 112, 6, 0, Math.PI * 2);
      ctx.fill();
      if (s === "listening") {
        const pulse = 1 + Math.sin(t * 6) * 0.04;
        ctx.save();
        ctx.translate(120, 120);
        ctx.scale(pulse, pulse);
        ctx.translate(-120, -120);
        ctx.strokeStyle = "rgba(94, 234, 212, 0.55)";
        ctx.lineWidth = 2;
        const r = 70 + Math.abs(Math.sin(t * 4)) * 10;
        ctx.beginPath();
        ctx.arc(120, 120, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = "#111";
        ctx.beginPath();
        ctx.arc(120, 155, 6, 0, Math.PI * 2);
        ctx.fill();
      } else if (s === "talking") {
        const open = 4 + Math.abs(Math.sin(t * 14)) * 14;
        ctx.beginPath();
        ctx.ellipse(120, 155, 16, open, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [animal]);

  return (
    <canvas
      ref={ref}
      className={`buddy-face ${ready ? "ready" : ""}`}
      width={240}
      height={240}
      aria-label={`Buddy face ${state}`}
    />
  );
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x + w, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
