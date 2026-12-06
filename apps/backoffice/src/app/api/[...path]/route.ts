import { NextResponse, type NextRequest } from "next/server";
import { ALLOWED_PREFIXES, API_URL, COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Backend-for-frontend proxy. The browser calls /api/admin/...; this handler adds the staff token from the httpOnly
 * cookie and forwards to the API. Benefits: the token is invisible to page scripts (XSS can't steal it), there is no
 * CORS surface, and mutating calls are origin-checked here.
 * Streams are passed through untouched, so Server-Sent Events (live seat map) and file downloads work.
 */
async function forward(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const target = path.join("/");
  const allowed = ALLOWED_PREFIXES.some((p) => (p.endsWith("/") ? target.startsWith(p) : target === p || target.startsWith(`${p}/`)));
  if (!allowed) return NextResponse.json({ code: "NOT_FOUND" }, { status: 404 });

  const mutating = req.method !== "GET" && req.method !== "HEAD";
  if (mutating) {
    const origin = req.headers.get("origin");
    if (!origin || new URL(origin).host !== req.nextUrl.host) return NextResponse.json({ code: "BAD_ORIGIN" }, { status: 403 });
  }

  const token = req.cookies.get(COOKIE)?.value;
  const headers = new Headers();
  headers.set("accept", req.headers.get("accept") ?? "*/*");
  const ct = req.headers.get("content-type");
  if (ct) headers.set("content-type", ct);
  if (token) headers.set("authorization", `Bearer ${token}`);
  const fwd = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip");
  if (fwd) headers.set("x-forwarded-for", fwd);

  const upstream = await fetch(`${API_URL}/${target}${req.nextUrl.search}`, {
    method: req.method,
    headers,
    body: mutating ? await req.arrayBuffer() : undefined,
    cache: "no-store",
    signal: req.signal,
  }).catch(() => null);
  if (!upstream) return NextResponse.json({ code: "API_UNREACHABLE" }, { status: 502 });

  const out = new Headers();
  for (const h of ["content-type", "content-disposition", "cache-control", "content-length"]) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set("cache-control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
