import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui-style Button in the Babadok palette. `gold` is the orange primary action (name kept for existing call sites). */
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-bold tracking-wide transition-all disabled:pointer-events-none disabled:opacity-50 active:translate-y-px",
  {
    variants: {
      variant: {
        gold: "bg-gradient-to-b from-flame-400 to-flame-500 text-ink-950 shadow-glow hover:from-flame-300 hover:to-flame-400",
        crimson: "bg-brand-600 text-white shadow-sm hover:bg-brand-700",
        danger: "bg-danger-600 text-white shadow-sm hover:bg-danger-700",
        outline: "border border-brand-700/25 bg-white text-brand-800 shadow-sm hover:border-brand-700 hover:bg-brand-700 hover:text-white",
        ghost: "text-ink-900 hover:bg-ink-900/5",
        onDark: "border border-white/40 text-white hover:bg-white hover:text-brand-900",
      },
      size: { sm: "h-9 px-4", md: "h-11 px-5", lg: "h-14 px-8 text-base" },
    },
    defaultVariants: { variant: "gold", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, ...props }, ref) => (
  <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = "Button";
