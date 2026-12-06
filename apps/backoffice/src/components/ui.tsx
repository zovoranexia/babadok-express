import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-bold transition disabled:pointer-events-none disabled:opacity-50 active:translate-y-px",
  {
    variants: {
      variant: {
        gold: "bg-gold-500 text-ink-950 hover:bg-gold-400",
        crimson: "bg-crimson-600 text-white hover:bg-crimson-700",
        green: "bg-emerald-600 text-white hover:bg-emerald-700",
        dark: "bg-ink-900 text-white hover:bg-ink-700",
        outline: "border-2 border-ink-900/20 bg-white text-ink-900 hover:border-ink-900",
        ghost: "text-ink-700 hover:bg-ink-900/5",
      },
      size: { sm: "h-8 px-3", md: "h-10 px-4", lg: "h-12 px-6 text-base" },
    },
    defaultVariants: { variant: "gold", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, ...p }, ref) => <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...p} />);
Button.displayName = "Button";

export const inputCls = "h-10 w-full rounded-lg border border-ink-900/15 bg-white px-3 text-sm font-medium outline-none transition focus:border-gold-500 focus:ring-4 focus:ring-gold-400/30 disabled:bg-ink-100";

export function Card({ className, children, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5", className)} {...p}>{children}</div>;
}

export function PageTitle({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-4xl font-extrabold uppercase tracking-tight text-ink-950">{title}</h1>
        {sub ? <p className="mt-1 text-sm font-medium text-ink-500">{sub}</p> : null}
      </div>
      {children}
    </div>
  );
}

const TONES = {
  green: "bg-emerald-100 text-emerald-800",
  amber: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
  gray: "bg-ink-100 text-ink-700",
  gold: "bg-gold-100 text-gold-700",
} as const;
export function Badge({ tone = "gray", children, className }: { tone?: keyof typeof TONES; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider", TONES[tone], className)}>{children}</span>;
}

export function Notice({ tone, children }: { tone: "error" | "ok" | "info"; children: React.ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cn("rounded-lg px-3 py-2 text-sm font-semibold", tone === "error" ? "bg-crimson-50 text-crimson-700" : tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-cream-100 text-ink-700")}>
      {children}
    </p>
  );
}
