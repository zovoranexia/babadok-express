import { redirect } from "next/navigation";
import { Sidebar } from "@/components/sidebar";
import { SignOutButton } from "@/components/sign-out-button";
import { CAN, ROLE_LABEL, getStaff } from "@/lib/server";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const staff = await getStaff();
  if (!staff) redirect("/login");
  const allowed = Object.entries(CAN).filter(([, roles]) => roles.includes(staff.role)).map(([k]) => k);
  if (allowed.length === 0) {
    // e.g. a Conductor account: valid login, but nothing here is theirs. (Also avoids a redirect loop on "/".)
    return (
      <main className="grid min-h-dvh place-items-center bg-cream-100 px-6">
        <div className="max-w-md rounded-2xl bg-white p-8 text-center shadow-card">
          <h1 className="font-display text-3xl font-extrabold uppercase text-ink-950">Wrong app</h1>
          <p className="mt-3 text-ink-500">{ROLE_LABEL[staff.role]} accounts use the Conductor app, not the back-office. Please sign out and open the Conductor app.</p>
          <div className="mt-6"><SignOutButton /></div>
        </div>
      </main>
    );
  }
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <Sidebar staff={staff} roleLabel={ROLE_LABEL[staff.role]} allowed={allowed} />
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:py-8">{children}</main>
    </div>
  );
}
