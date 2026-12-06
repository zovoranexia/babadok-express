import type { ReactNode } from "react";

/**
 * The bus cut-out with a soft aura and two blinking headlights (styles: `.glow-bus` in globals.css).
 * Purely decorative and static in layout. Lamp positions are fractions of `bus.webp` (1000 × 627).
 */
export function GlowBus({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`glow-bus relative ${className ?? ""}`}>
      <span aria-hidden className="glow-bus__aura" />
      {children}
      <span aria-hidden className="glow-bus__lamp glow-bus__lamp--corner" />
      <span aria-hidden className="glow-bus__lamp glow-bus__lamp--main" />
    </div>
  );
}
