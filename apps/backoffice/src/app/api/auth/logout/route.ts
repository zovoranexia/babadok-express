import { NextResponse, type NextRequest } from "next/server";
import { COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.nextUrl.host) return NextResponse.json({ code: "BAD_ORIGIN" }, { status: 403 });
  const out = NextResponse.json({ ok: true });
  out.cookies.delete(COOKIE);
  return out;
}
