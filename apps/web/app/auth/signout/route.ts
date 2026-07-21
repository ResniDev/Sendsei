import { NextResponse, type NextRequest } from "next/server";
import { AUTH_NO_STORE_HEADERS } from "@/lib/auth/response-headers";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    if (data?.claims?.sub) await supabase.auth.signOut();
  } catch {
    // A missing deployment configuration should still return to the public site.
  }
  return NextResponse.redirect(new URL("/login", request.url), { status: 303, headers: AUTH_NO_STORE_HEADERS });
}
