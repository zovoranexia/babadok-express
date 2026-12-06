"use client";

import { useLayoutEffect, useState } from "react";
import { Logo } from "@/components/logo";

const KEY = "bb-intro-seen";
type Phase = "show" | "leaving" | "gone";

/**
 * Logo loading animation: the Babadok wordmark fades up out of a soft orange glow while a progress line fills, then the
 * two blue panels part. Played once per browser session; returning visitors never see it.
 *
 * It is part of the server-rendered HTML (so there is no flash of the page behind it), animates from CSS alone
 * (so it runs while React is still hydrating), and a CSS failsafe removes it even if scripting never starts.
 */
export function IntroLoader({ label, tagline }: { label: string; tagline: string }) {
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
        <div className="relative">
          <div className="intro-glow absolute -inset-10 rounded-full" aria-hidden />
          <Logo variant="dark" priority className="intro-logo relative w-full drop-shadow-[0_8px_24px_rgba(0,0,0,0.35)]" />
        </div>
        <p className="intro-word mt-8 text-center text-[11px] font-bold uppercase tracking-[0.32em] text-brand-100">{tagline}</p>
        <div className="mx-auto mt-6 h-[3px] w-48 overflow-hidden rounded-full bg-white/15" aria-hidden>
          <div className="intro-bar h-full origin-left rounded-full bg-gradient-to-r from-flame-500 to-flame-300" />
        </div>
      </div>
    </div>
  );
}
