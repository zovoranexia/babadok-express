import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { API_URL, COOKIE } from "@/lib/session";
import type { Staff } from "@/lib/types";

/** Resolve the signed-in staff member from the httpOnly cookie by asking the API (which verifies signature, expiry and role). */
export async function getStaff(): Promise<Staff | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const res = await fetch(`${API_URL}/auth/me`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
    return res.ok ? ((await res.json()) as Staff) : null;
  } catch {
    return null;
  }
}

/** Page-level guard: not signed in → login; signed in but the role can't use this area → home. */
export async function requireRole(area: NavKey): Promise<Staff> {
  const staff = await getStaff();
  if (!staff) redirect("/login");
  if (!CAN[area].includes(staff.role)) redirect("/");
  return staff;
}

export const ROLE_LABEL: Record<Staff["role"], string> = {
  SUPER_ADMIN: "Super admin",
  OPERATOR_ADMIN: "Operations",
  MANIFEST_ADMIN: "Manifest officer",
  AGENT: "Loket agent",
  CONDUCTOR: "Conductor",
};

export type NavKey = "dashboard" | "schedules" | "timetable" | "fleet" | "routes" | "manifests" | "pos" | "messages" | "workers" | "fx" | "audit";
export const CAN: Record<NavKey, Staff["role"][]> = {
  dashboard: ["SUPER_ADMIN", "OPERATOR_ADMIN", "MANIFEST_ADMIN", "AGENT"],
  schedules: ["SUPER_ADMIN", "OPERATOR_ADMIN", "MANIFEST_ADMIN", "AGENT"],
  timetable: ["SUPER_ADMIN", "OPERATOR_ADMIN", "MANIFEST_ADMIN", "AGENT"],
  fleet: ["SUPER_ADMIN", "OPERATOR_ADMIN"],
  routes: ["SUPER_ADMIN", "OPERATOR_ADMIN", "MANIFEST_ADMIN", "AGENT"],
  manifests: ["SUPER_ADMIN", "OPERATOR_ADMIN", "MANIFEST_ADMIN"],
  pos: ["SUPER_ADMIN", "OPERATOR_ADMIN", "AGENT"],
  messages: ["SUPER_ADMIN", "OPERATOR_ADMIN"],
  workers: ["SUPER_ADMIN", "OPERATOR_ADMIN"],
  fx: ["SUPER_ADMIN", "OPERATOR_ADMIN"],
  audit: ["SUPER_ADMIN", "OPERATOR_ADMIN"],
};
