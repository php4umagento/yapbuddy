"use client";

import { useEffect, useState, useRef, useCallback, type RefObject } from "react";

/** Reactive prefers-reduced-motion (updates when OS setting changes). */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return reduced;
}

/** Fire once when element enters the viewport. */
export function useInView<T extends Element>(
  opts: { once?: boolean; rootMargin?: string; threshold?: number } = {},
): [RefObject<T | null>, boolean] {
  const { once = true, rootMargin = "0px", threshold = 0.25 } = opts;
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) {
          if (!once) setInView(false);
          return;
        }
        setInView(true);
        if (once) io.disconnect();
      },
      { rootMargin, threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [once, rootMargin, threshold]);

  return [ref, inView];
}

export type Beat = { ms: number; [k: string]: unknown };

/** Timed step sequencer (LandingStickDemo pattern). */
export function useBeats<T extends Beat>(seq: T[], enabled = true): { beat: T; index: number; reset: () => void } {
  const [i, setI] = useState(0);
  const reset = useCallback(() => setI(0), []);
  useEffect(() => {
    if (!enabled || seq.length === 0) return;
    const beat = seq[i] ?? seq[0]!;
    const id = window.setTimeout(() => setI((n) => (n + 1) % seq.length), beat.ms);
    return () => window.clearTimeout(id);
  }, [enabled, i, seq]);
  return { beat: seq[i] ?? seq[0]!, index: i, reset };
}
