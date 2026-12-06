import Image from "next/image";
import { cn } from "@/lib/utils";

const FILES = { color: "/brand/logo-color.svg", dark: "/brand/logo-dark.svg", white: "/brand/logo-white.svg" } as const;

/**
 * The Babadok Express wordmark (flame B, brush script, EXPRESS and the drum), traced from the brand logo as clean vectors.
 * `color` for light backgrounds, `dark` (white EXPRESS) for blue/navy backgrounds, `white` for one-colour use.
 * Size it by height or width with a class; the aspect ratio is fixed at 1139 : 296.
 */
export function Logo({ variant = "color", className, priority = false }: { variant?: keyof typeof FILES; className?: string; priority?: boolean }) {
  return <Image src={FILES[variant]} alt="Babadok Express" width={1139} height={296} unoptimized priority={priority} className={cn("h-auto", className)} />;
}

/** The flame "B" on its own: the compact brand mark. */
export function LogoMark({ variant = "color", className }: { variant?: "color" | "white"; className?: string }) {
  return <Image src={variant === "color" ? "/brand/mark-color.svg" : "/brand/mark-white.svg"} alt="" width={432} height={248} unoptimized className={cn("h-auto", className)} />;
}
