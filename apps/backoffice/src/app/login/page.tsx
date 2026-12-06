import Image from "next/image";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { getStaff } from "@/lib/server";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await getStaff()) redirect("/");
  return (
    <main className="night-backdrop grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center text-white">
          <Image src="/brand/logo-dark.svg" alt="Babadok Express" width={1139} height={296} unoptimized priority className="h-auto w-72 drop-shadow-[0_12px_24px_rgba(0,0,0,.4)]" />
          <p className="mt-4 font-display text-sm font-bold uppercase tracking-[0.3em] text-flame-300">Staff back-office</p>
        </div>
        <div className="overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="flame-strip" aria-hidden />
          <div className="p-7">
            <h1 className="font-display text-3xl font-extrabold text-ink-950">Sign in</h1>
            <p className="mt-1 text-sm text-ink-500">Authorised staff only. Access to passenger data is logged.</p>
            <LoginForm />
          </div>
        </div>
      </div>
    </main>
  );
}
