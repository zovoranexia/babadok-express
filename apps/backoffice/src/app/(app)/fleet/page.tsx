import { FleetView } from "@/components/fleet-view";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Fleet & crew" };

export default async function Page() {
  await requireRole("fleet");
  return <FleetView />;
}
