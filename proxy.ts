import { NextResponse, type NextRequest } from "next/server";
import { basePath, localizedPath } from "./lib/locale";

export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  const path = basePath(url.pathname);
  const english = path !== url.pathname;
  const admin = path.startsWith("/admin");
  const preferred = request.cookies.get("studio_locale")?.value === "en";
  if (!admin && !english && preferred) {
    url.pathname = localizedPath(path, "en");
    return NextResponse.redirect(url);
  }
  const headers = new Headers(request.headers);
  headers.set("x-studio-locale", english || (admin && preferred) ? "en" : "ka");
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/", "/about", "/gallery", "/en", "/en/about", "/en/gallery", "/admin", "/admin/login"],
};
