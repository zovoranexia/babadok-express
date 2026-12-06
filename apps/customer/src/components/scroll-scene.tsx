"use client";

import { createElement, useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * Scroll-linked parallax without a library. While the section is near the viewport it publishes three CSS variables
 * on itself (updated at most once per frame), and CSS does the rest (`.plx` in globals.css):
 *
 *   --so  how far the section has scrolled OUT of the top of the screen, 0 → 1   (hero depth layers)
 *   --sp  how far it has travelled through the screen (enter → leave), 0 → 1
 *   --k   `--sp` remapped to the `range` window, 0 → 1                           (the bus driving along a route)
 *
 * No scroll listener runs while the section is off-screen, and nothing runs at all for visitors who asked for
 * reduced motion (the variables keep their CSS fallbacks, so the page is simply static).
 */
export function ScrollScene({
  as = "div",
  className,
  style,
  id,
  range = [0.2, 0.7],
  children,
}: {
  as?: "div" | "section";
  className?: string;
  style?: CSSProperties;
  id?: string;
  range?: [number, number];
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [from, to] = range;

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const sp = clamp((vh - r.top) / (vh + r.height));
      el.style.setProperty("--so", clamp(-r.top / Math.max(1, r.height)).toFixed(4));
      el.style.setProperty("--sp", sp.toFixed(4));
      el.style.setProperty("--k", clamp((sp - from) / (to - from)).toFixed(4));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const listen = () => {
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onScroll, { passive: true });
      update();
    };
    const unlisten = () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };

    const io = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? listen() : unlisten()), { rootMargin: "25% 0px" });
    io.observe(el);
    return () => {
      io.disconnect();
      unlisten();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [from, to]);

  return createElement(as, { ref, id, className, style }, children);
}
