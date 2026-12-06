import { cn } from "@/lib/utils";

/** Woven ikat border — the visual signature of the brand. Pure CSS background, so it's free to repeat anywhere. */
export function TaisBand({ className }: { className?: string }) {
  return <div aria-hidden className={cn("tais-strip w-full", className)} />;
}
