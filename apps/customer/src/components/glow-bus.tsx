import type { ReactNode } from "react";

/**
 * The bus cut-out with a soft aura and two blinking headlights (styles: `.glow-bus` in globals.css).
 * Purely decorative and static in layout. Lamp positions are fractions of the 1000 × 647 cut-outs
 * (`bus-left.webp` faces left, `bus-right.webp` faces right).
 */
export function GlowBus({ children, className, facing = "left" }: { children: ReactNode; className?: string; facing?: "left" | "right" }) {
  return (
    <div className={`glow-bus relative ${className ?? ""}`} data-facing={facing}>
      <span aria-hidden className="glow-bus__aura" />
      {children}
      <span aria-hidden className="glow-bus__lamp glow-bus__lamp--corner" />
      <span aria-hidden className="glow-bus__lamp glow-bus__lamp--main" />
    </div>
  );
}
