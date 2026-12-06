import { WorkersView } from "@/components/workers-view";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Workers" };

export default async function Page() {
  await requireRole("workers");
  return <WorkersView />;
}
