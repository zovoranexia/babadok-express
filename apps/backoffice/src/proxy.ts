import { NextResponse, type NextRequest } from "next/server";
import { COOKIE } from "@/lib/session";

/** Cheap first gate: no cookie → login. The real check (signature, expiry, role) happens against the API in the layout. */
export function proxy(req: NextRequest) {
  if (!req.cookies.get(COOKIE)?.value) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!api|_next|brand|favicon|login|.*\\..*).*)"] };
