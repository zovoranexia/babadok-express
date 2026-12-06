import { PosSale } from "@/components/pos-sale";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Loket (POS)" };

export default async function Page() {
  await requireRole("pos");
  return <PosSale />;
}
