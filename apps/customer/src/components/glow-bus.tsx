import type { ReactNode } from "react";

/**
 * The bus with a soft gold aura and two blinking headlights (styles: `.glow-bus` in globals.css).
 * Purely decorative and static in layout: nothing follows the mouse. Lamp positions are fractions of the bus image
 * (`bus-hero.webp`, 1027 × 509): left corner lamp at 8.6 % / 78.2 %, main lamp at 24.7 % / 79.6 %.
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
