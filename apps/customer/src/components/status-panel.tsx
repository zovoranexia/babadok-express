import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A calm, centred message card for empty and error states (booking not found, nothing saved yet, …). */
export function StatusPanel({ icon, title, body, children, tone = "info", className }: { icon: ReactNode; title: string; body?: string; children?: ReactNode; tone?: "info" | "warn"; className?: string }) {
  return (
    <div role="status" className={cn("relative isolate overflow-hidden rounded-3xl bg-white px-6 py-12 text-center shadow-card ring-1 ring-ink-900/5 sm:px-12", className)}>
      <div aria-hidden className={cn("absolute -top-24 left-1/2 -z-10 h-56 w-56 -translate-x-1/2 rounded-full blur-3xl", tone === "warn" ? "bg-flame-400/20" : "bg-brand-500/15")} />
      <span className={cn("mx-auto flex h-16 w-16 items-center justify-center rounded-2xl shadow-md", tone === "warn" ? "bg-flame-500 text-ink-950 shadow-flame-500/30" : "bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-brand-700/30")}>{icon}</span>
      <h2 className="mt-6 font-display text-2xl font-extrabold tracking-tight text-ink-950">{title}</h2>
      {body ? <p className="mx-auto mt-3 max-w-md text-[15px] leading-relaxed text-ink-500">{body}</p> : null}
      {children ? <div className="mt-8 flex flex-wrap items-center justify-center gap-3">{children}</div> : null}
    </div>
  );
}
