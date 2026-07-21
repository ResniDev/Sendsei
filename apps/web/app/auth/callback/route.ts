import { NextResponse, type NextRequest } from "next/server";
import { isAllowedLoginEmail } from "@/lib/auth/email-allowlist";
import { AUTH_NO_STORE_HEADERS } from "@/lib/auth/response-headers";
import { safeNextPath } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const next = safeNextPath(request.nextUrl.searchParams.get("next"), "/analyze");
  if (code) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        const { data: claimsData } = await supabase.auth.getClaims();
        if (isAllowedLoginEmail(claimsData?.claims?.email)) {
          return NextResponse.redirect(new URL(next, request.url), { headers: AUTH_NO_STORE_HEADERS });
        }
        await supabase.auth.signOut();
        const denied = new URL("/login", request.url);
        denied.searchParams.set("next", next);
        denied.searchParams.set("error", "account_not_allowed");
        return NextResponse.redirect(denied, { headers: AUTH_NO_STORE_HEADERS });
      }
    } catch {
      // Redirect below with a user-safe error code.
    }
  }
  const login = new URL("/login", request.url);
  login.searchParams.set("next", next);
  login.searchParams.set("error", "oauth_callback_failed");
  return NextResponse.redirect(login, { headers: AUTH_NO_STORE_HEADERS });
}
