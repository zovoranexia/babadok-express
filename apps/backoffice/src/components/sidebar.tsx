"use client";

import { Activity, Banknote, Bus, CalendarClock, LayoutDashboard, LogOut, Mail, Map, ScrollText, ShieldCheck, Ticket } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import type { Staff } from "@/lib/types";

const ITEMS = [
  { key: "dashboard", href: "/", label: "Dashboard", icon: LayoutDashboard },
  { key: "schedules", href: "/schedules", label: "Schedules & crew", icon: CalendarClock },
  { key: "routes", href: "/routes", label: "Routes & fares", icon: Map },
  { key: "manifests", href: "/manifests", label: "Manifests", icon: ShieldCheck },
  { key: "pos", href: "/pos", label: "Loket (POS)", icon: Ticket },
  { key: "messages", href: "/messages", label: "Messages", icon: Mail },
  { key: "workers", href: "/workers", label: "Workers", icon: Activity },
  { key: "fx", href: "/fx", label: "Exchange rate", icon: Banknote },
  { key: "audit", href: "/audit", label: "Audit log", icon: ScrollText },
] as const;

export function Sidebar({ staff, roleLabel, allowed }: { staff: Staff; roleLabel: string; allowed: string[] }) {
  const path = usePathname();
  const router = useRouter();
  const items = ITEMS.filter((i) => allowed.includes(i.key));

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <aside className="flex w-full shrink-0 flex-col bg-ink-950 text-cream-50 lg:sticky lg:top-0 lg:h-dvh lg:w-64">
      <div className="tais-strip" aria-hidden />
      <div className="flex items-center gap-3 px-5 py-5">
        <Image src="/brand/logo.webp" alt="" width={48} height={49} className="h-12 w-auto" priority />
        <div className="leading-none">
          <p className="font-display text-lg font-extrabold uppercase italic text-gold-400">Babadok</p>
          <p className="font-display text-xs font-bold uppercase italic tracking-[0.25em] text-cream-200/70">Back-office</p>
        </div>
      </div>

      <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-visible">
        {items.map(({ key, href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link key={key} href={href} aria-current={active ? "page" : undefined} className={cn("flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition", active ? "bg-gold-500 text-ink-950" : "text-cream-200/80 hover:bg-white/10 hover:text-white")}>
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="hidden border-t border-white/10 p-4 lg:block">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-crimson-600 font-bold">{staff.name.slice(0, 1)}</span>
          <div className="min-w-0 text-sm">
            <p className="truncate font-bold">{staff.name}</p>
            <p className="truncate text-xs text-cream-200/60">{roleLabel}</p>
          </div>
        </div>
        <button type="button" onClick={logout} className="mt-3 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-cream-200/70 transition hover:bg-white/10 hover:text-white">
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </button>
        <p className="mt-3 flex items-center gap-1.5 text-[10px] font-medium text-cream-200/40"><Bus className="h-3 w-3" aria-hidden />WITA UTC+8 · TLT UTC+9</p>
      </div>
    </aside>
  );
}
