import { AuditView } from "@/components/audit-view";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Audit log" };

export default async function Page() {
  await requireRole("audit");
  return <AuditView />;
}
