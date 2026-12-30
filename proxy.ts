import createMiddleware from "next-intl/middleware";
import { NextRequest } from "next/server";
import { routing } from "./i18n/routing";
import { updateSession } from "@/lib/supabase/middleware";

const intlMiddleware = createMiddleware(routing);

export default async function proxy(request: NextRequest) {
  // Refresh Supabase auth cookies first; updateSession also updates request.cookies,
  // so next-intl sees the refreshed session. Preserve those cookies on the final
  // localized response (including redirects).
  const supabaseResponse = await updateSession(request);
  const response = intlMiddleware(request);

  for (const cookie of supabaseResponse.cookies.getAll()) {
    response.cookies.set(cookie);
  }

  return response;
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};