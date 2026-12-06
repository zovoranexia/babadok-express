"use client";

import { createElement, useEffect, useRef, type ReactNode } from "react";

/**
 * Fade-and-rise when the element scrolls into view (`.reveal` in globals.css). `index` staggers siblings.
 * The hidden state only applies when scripting is enabled and motion isn't reduced, so the content is never lost.
 */
export function Reveal({
  as = "div",
  index = 0,
  className,
  children,
}: {
  as?: "div" | "li" | "section" | "p" | "h2";
  index?: number;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) {
      el.dataset.in = "";
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          el.dataset.in = "";
          io.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return createElement(as, { ref, className: `reveal ${className ?? ""}`, style: { "--i": index } }, children);
}
