import { NextResponse, type NextRequest } from "next/server";
import { API_URL, COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Logs in against the API and stores the token in an httpOnly, SameSite=Strict cookie. The token is never sent to page JavaScript. */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.nextUrl.host) return NextResponse.json({ code: "BAD_ORIGIN" }, { status: 403 });

  const body = await req.json().catch(() => null);
  const res = await fetch(`${API_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "" },
    body: JSON.stringify(body),
    cache: "no-store",
  }).catch(() => null);
  if (!res) return NextResponse.json({ code: "API_UNREACHABLE" }, { status: 502 });

  const data = (await res.json().catch(() => ({}))) as { token?: string; staff?: unknown; expiresAt?: string; code?: string; message?: { code?: string } };
  if (!res.ok || !data.token) return NextResponse.json({ code: data.code ?? data.message?.code ?? "LOGIN_FAILED" }, { status: res.status });

  const out = NextResponse.json({ staff: data.staff });
  out.cookies.set(COOKIE, data.token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: data.expiresAt ? new Date(data.expiresAt) : undefined,
  });
  return out;
}
