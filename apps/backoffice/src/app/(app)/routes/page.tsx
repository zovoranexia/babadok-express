import { RouteEditor } from "@/components/route-editor";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Routes & fares" };

export default async function Page() {
  const staff = await requireRole("routes");
  return <RouteEditor role={staff.role} />;
}
