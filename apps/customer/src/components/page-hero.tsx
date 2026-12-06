import { FlameBand } from "@/components/flame-band";

/** Blue page header used by every inner page. */
export function PageHero({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className="night-backdrop relative isolate text-white">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-12">
        <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-flame-300">
          <span aria-hidden className="h-px w-8 bg-flame-400" />
          {kicker}
        </p>
        <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
        {sub ? <p className="mt-2 max-w-2xl text-brand-100/90">{sub}</p> : null}
      </div>
      <FlameBand />
    </div>
  );
}
