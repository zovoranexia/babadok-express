import { NextResponse, type NextRequest } from "next/server";
import { isLocale, negotiateLocale } from "@babadok/shared";

/** Redirect un-prefixed URLs to the visitor's language: saved choice → Accept-Language → English. */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const first = pathname.split("/")[1];
  if (isLocale(first)) return NextResponse.next();

  const saved = req.cookies.get("bb_locale")?.value;
  const locale = isLocale(saved) ? saved : negotiateLocale(req.headers.get("accept-language"));
  const url = req.nextUrl.clone();
  url.pathname = `/${locale}${pathname === "/" ? "" : pathname}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next|api|brand|favicon|.*\\..*).*)"] };
