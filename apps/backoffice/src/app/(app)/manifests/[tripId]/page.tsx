import { ManifestVerifier } from "@/components/manifest-verifier";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Verify passports" };

export default async function Page({ params }: { params: Promise<{ tripId: string }> }) {
  await requireRole("manifests");
  const { tripId } = await params;
  return <ManifestVerifier tripId={decodeURIComponent(tripId)} />;
}
