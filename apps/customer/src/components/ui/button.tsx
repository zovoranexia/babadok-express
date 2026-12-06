import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui-style Button, re-skinned to the Babadok palette. */
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-bold tracking-wide transition-all disabled:pointer-events-none disabled:opacity-50 active:translate-y-px",
  {
    variants: {
      variant: {
        gold: "bg-gold-500 text-ink-950 shadow-glow hover:bg-gold-400",
        crimson: "bg-crimson-600 text-white hover:bg-crimson-700",
        outline: "border-2 border-ink-900/80 bg-white/60 text-ink-900 hover:bg-ink-900 hover:text-white",
        ghost: "text-ink-900 hover:bg-ink-900/5",
        onDark: "border-2 border-white/70 text-white hover:bg-white hover:text-ink-950",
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
