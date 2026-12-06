import { SchedulesGrid } from "@/components/schedules-grid";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Schedules & crew" };

export default async function Page() {
  const staff = await requireRole("schedules");
  return <SchedulesGrid role={staff.role} />;
}
