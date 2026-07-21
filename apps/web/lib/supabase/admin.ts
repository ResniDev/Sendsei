import { createClient } from "@supabase/supabase-js";
import { requireSupabaseAdminConfig } from "./config";

export function createAdminClient() {
  const { url, secretKey } = requireSupabaseAdminConfig();
  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
