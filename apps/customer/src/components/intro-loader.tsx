"use client";

import Image from "next/image";
import { useLayoutEffect, useState } from "react";

const KEY = "bb-intro-seen";
type Phase = "show" | "leaving" | "gone";

/**
 * Logo loading animation: a gold ring draws itself around the roundel while a progress bar fills, then the two
 * red curtains part. Played once per browser session; returning visitors never see it.
 *
 * It is part of the server-rendered HTML (so there is no flash of the page behind it), animates from CSS alone
 * (so it runs while React is still hydrating), and a CSS failsafe removes it even if scripting never starts.
 */
export function IntroLoader({ label, brand, tagline }: { label: string; brand: string; tagline: string }) {
  const [phase, setPhase] = useState<Phase>("show");

  useLayoutEffect(() => {
    const root = document.documentElement;
    let seen = false;
    try {
      seen = sessionStorage.getItem(KEY) === "1";
    } catch {
      /* storage blocked: just play it */
    }
    if (seen) {
      root.dataset.intro = "seen";
      setPhase("gone");
      return;
    }

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const minMs = reduced ? 250 : 2000;
    const t0 = performance.now();
    const timers: number[] = [];
    let leaving = false;

    const leave = () => {
      if (leaving) return;
      leaving = true;
      setPhase("leaving");
      try {
        sessionStorage.setItem(KEY, "1");
      } catch {
        /* ignore */
      }
      timers.push(window.setTimeout(() => setPhase("gone"), reduced ? 50 : 1050));
    };
    const whenReady = () => timers.push(window.setTimeout(leave, Math.max(0, minMs - (performance.now() - t0))));

    if (document.readyState === "complete") whenReady();
    else window.addEventListener("load", whenReady, { once: true });
    timers.push(window.setTimeout(leave, 4500)); // never hold the page hostage to a slow asset

    return () => {
      window.removeEventListener("load", whenReady);
      timers.forEach(clearTimeout);
    };
  }, []);

  if (phase === "gone") return null;

  return (
    <div className="intro" data-phase={phase} role="status" aria-live="polite" aria-label={label}>
      <div className="intro-panel intro-top" />
      <div className="intro-panel intro-bottom" />
      <div className="intro-core">
        <div className="relative mx-auto h-44 w-44 sm:h-52 sm:w-52">
          <svg viewBox="0 0 100 100" className="intro-ring absolute inset-0 h-full w-full" aria-hidden>
            <circle cx="50" cy="50" r="47" fill="none" stroke="rgb(245 185 33 / 0.22)" strokeWidth="1.2" />
            <circle cx="50" cy="50" r="47" fill="none" stroke="#f5b921" strokeWidth="2" strokeLinecap="round" pathLength={1} className="intro-ring-draw" />
          </svg>
          <div className="intro-glow absolute inset-5 rounded-full" aria-hidden />
          <Image src="/brand/logo.webp" alt="" width={160} height={163} preload className="intro-logo absolute inset-[14%] h-[72%] w-[72%] object-contain" />
        </div>
        <p className="intro-word mt-7 text-center font-display text-3xl font-extrabold uppercase italic tracking-tight text-white sm:text-4xl">
          {brand}
        </p>
        <p className="intro-word mt-1 text-center font-display text-sm font-bold uppercase tracking-[0.32em] text-gold-400" style={{ animationDelay: "0.75s" }}>
          {tagline}
        </p>
        <div className="mx-auto mt-7 h-1 w-48 overflow-hidden rounded-full bg-white/15" aria-hidden>
          <div className="intro-bar h-full origin-left rounded-full bg-gold-400" />
        </div>
      </div>
    </div>
  );
}
