import { DashboardView } from "@/components/dashboard-view";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Dashboard" };

export default async function Page() {
  const staff = await requireRole("dashboard");
  return <DashboardView role={staff.role} />;
}
