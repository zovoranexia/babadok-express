import { TaisBand } from "@/components/tais-band";

/** Crimson page header used by every inner page. */
export function PageHero({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className="tais-backdrop text-white">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <p className="font-display text-sm font-bold uppercase tracking-[0.22em] text-gold-300">{kicker}</p>
        <h1 className="mt-1 font-display text-4xl font-extrabold uppercase sm:text-5xl">{title}</h1>
        {sub ? <p className="mt-2 text-cream-100/90">{sub}</p> : null}
      </div>
      <TaisBand />
    </div>
  );
}
