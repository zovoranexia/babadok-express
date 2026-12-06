import { cn } from "@/lib/utils";

/** A thin line in the brand's flame gradient: the one decorative rule used across the site. */
export function FlameBand({ className }: { className?: string }) {
  return <div aria-hidden className={cn("flame-strip w-full", className)} />;
}
