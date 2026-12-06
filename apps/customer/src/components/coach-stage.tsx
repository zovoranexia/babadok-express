import Image from "next/image";
import { useId, type CSSProperties, type ReactNode } from "react";
import { GlowBus } from "@/components/glow-bus";
import { cn } from "@/lib/utils";

/**
 * The coach on its stage: a soft halo, a contact shadow, two orbit lines under the wheels, the coach itself
 * (with a paint glint and blinking headlights) and any chips passed as children.
 *
 *   motion="hero"    the coach decelerates in once, with scroll parallax (needs a <ScrollScene/> ancestor for `--so`)
 *   motion="arrive"  the coach slides in as the section scrolls into view (needs a <ScrollScene/> ancestor for `--k`)
 *
 * Without scripting, or with reduced motion, both settle at their resting position.
 */
export function CoachStage({
  alt,
  priority = false,
  sizes,
  motion = "hero",
  className,
  children,
}: {
  alt: string;
  priority?: boolean;
  sizes: string;
  motion?: "hero" | "arrive";
  className?: string;
  children?: ReactNode;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const hero = motion === "hero";

  return (
    <div className={cn("relative aspect-[1000/700]", className)}>
      <div aria-hidden className="hero-halo absolute inset-[-4%] rounded-full bg-[radial-gradient(closest-side,rgb(255_148_75/0.40),rgb(37_99_214/0.42)_50%,transparent_72%)] blur-xl" />

      <svg aria-hidden viewBox="0 0 1000 700" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        <defs>
          <linearGradient id={`${uid}-orbit`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#ff944b" stopOpacity="0" />
            <stop offset="0.5" stopColor="#ff944b" />
            <stop offset="1" stopColor="#f26b21" stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* a platform of two orbit lines under the coach: only their lower arcs show below the wheels */}
        <ellipse cx="500" cy="622" rx="478" ry="66" fill="none" stroke={`url(#${uid}-orbit)`} strokeWidth="3.5" strokeLinecap="round" pathLength="400" strokeDasharray="130 70" className="orbit" />
        <ellipse cx="500" cy="622" rx="520" ry="92" fill="none" stroke="#fff" strokeOpacity="0.32" strokeWidth="1.6" strokeLinecap="round" pathLength="400" strokeDasharray="46 154" className="orbit-rev" />
      </svg>

      <div aria-hidden className="absolute inset-x-[10%] bottom-[5%] h-[9%] rounded-[50%] bg-brand-950/70 blur-xl" />

      <div
        className={cn("absolute inset-x-0 bottom-[9%]", hero ? "plx" : "coach-arrive")}
        style={(hero ? { "--y": "40px", "--x": "-60px", "--s": 0.05 } : {}) as CSSProperties}
      >
        <div className={hero ? "bus-settle" : undefined}>
          <div className="bus-float">
            <GlowBus>
              <Image src="/brand/bus-left-clear.webp" alt={alt} width={1000} height={647} priority={priority} sizes={sizes} className="relative h-auto w-full drop-shadow-[0_22px_26px_rgba(2,10,40,0.45)]" />
              <span aria-hidden className="bus-glint" />
            </GlowBus>
          </div>
        </div>
      </div>

      {children}
    </div>
  );
}
