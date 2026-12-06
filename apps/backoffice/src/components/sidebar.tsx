"use client";

import { Activity, Banknote, Bus, CalendarClock, CalendarDays, LayoutDashboard, LogOut, Mail, Map, ScrollText, ShieldCheck, Ticket, UsersRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import type { Staff } from "@/lib/types";

const ITEMS = [
  { key: "dashboard", href: "/", label: "Dashboard", icon: LayoutDashboard },
  { key: "schedules", href: "/schedules", label: "Schedules & crew", icon: CalendarClock },
  { key: "timetable", href: "/timetable", label: "Timetable", icon: CalendarDays },
  { key: "fleet", href: "/fleet", label: "Fleet & crew", icon: UsersRound },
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
    <aside className="flex w-full shrink-0 flex-col bg-brand-950 text-mist-50 lg:sticky lg:top-0 lg:h-dvh lg:w-64">
      <div className="flame-strip" aria-hidden />
      <div className="px-5 pb-4 pt-5">
        <Image src="/brand/logo-dark.svg" alt="Babadok Express" width={1139} height={296} unoptimized priority className="h-auto w-44" />
        <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.28em] text-mist-200/70">Back-office</p>
      </div>

      <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-visible">
        {items.map(({ key, href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link key={key} href={href} aria-current={active ? "page" : undefined} className={cn("flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition", active ? "bg-flame-500 text-ink-950" : "text-mist-200/80 hover:bg-white/10 hover:text-white")}>
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="hidden border-t border-white/10 p-4 lg:block">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-600 font-bold">{staff.name.slice(0, 1)}</span>
          <div className="min-w-0 text-sm">
            <p className="truncate font-bold">{staff.name}</p>
            <p className="truncate text-xs text-mist-200/60">{roleLabel}</p>
          </div>
        </div>
        <button type="button" onClick={logout} className="mt-3 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-mist-200/70 transition hover:bg-white/10 hover:text-white">
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </button>
        <p className="mt-3 flex items-center gap-1.5 text-[10px] font-medium text-mist-200/40"><Bus className="h-3 w-3" aria-hidden />WITA UTC+8 · TLT UTC+9</p>
      </div>
    </aside>
  );
}
