import { FxView } from "@/components/fx-view";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Exchange rate" };

export default async function Page() {
  await requireRole("fx");
  return <FxView />;
}
