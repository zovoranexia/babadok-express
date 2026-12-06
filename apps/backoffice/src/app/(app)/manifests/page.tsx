import { ManifestList } from "@/components/manifest-list";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Manifests" };

export default async function Page() {
  await requireRole("manifests");
  return <ManifestList />;
}
