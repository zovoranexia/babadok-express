import { TimetableView } from "@/components/timetable-view";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Timetable" };

export default async function Page() {
  const staff = await requireRole("timetable");
  return <TimetableView role={staff.role} />;
}
