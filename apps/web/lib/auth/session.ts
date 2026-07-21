import { redirect } from "next/navigation";
import { errorResponse } from "@/lib/analysis/http";
import { supabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { isAllowedLoginEmail } from "./email-allowlist";
export { safeNextPath } from "./safe-next-path";
import { safeNextPath } from "./safe-next-path";

export interface AuthenticatedUser {
  id: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
}

export async function getAuthenticatedUser(): Promise<AuthenticatedUser | null> {
  if (!supabasePublicConfig()) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub || !isAllowedLoginEmail(data.claims.email)) return null;
  const claims = data.claims;
  return {
    id: claims.sub,
    ...(typeof claims.email === "string" ? { email: claims.email } : {}),
    ...(typeof claims.name === "string" ? { name: claims.name } : {}),
    ...(typeof claims.picture === "string" ? { avatarUrl: claims.picture } : {}),
  };
}

export async function requirePageUser(nextPath: string) {
  const user = await getAuthenticatedUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(safeNextPath(nextPath, "/analyze"))}`);
  return user;
}

export async function requireApiUser(): Promise<AuthenticatedUser | Response> {
  const user = await getAuthenticatedUser();
  return user ?? errorResponse("unauthorized", "Sign in with Google to continue.", 401);
}
