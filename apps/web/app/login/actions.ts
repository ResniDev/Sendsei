"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export async function signInWithGoogle(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString(), "/analyze");
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const configuredOrigin = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  const requestOrigin = `${protocol}://${host}`;
  const callbackUrl = new URL("/auth/callback", configuredOrigin || requestOrigin);
  callbackUrl.searchParams.set("next", next);

  let supabase;
  try {
    supabase = await createClient();
  } catch {
    redirect(`/login?next=${encodeURIComponent(next)}&error=auth_not_configured`);
  }
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: callbackUrl.toString(),
      scopes: "openid email profile",
    },
  });
  if (error || !data.url) {
    redirect(`/login?next=${encodeURIComponent(next)}&error=oauth_start_failed`);
  }
  redirect(data.url);
}
