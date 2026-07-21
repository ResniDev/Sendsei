const DEFAULT_SUPABASE_URL = "https://mhhnmqeiarmdoymvrase.supabase.co";

export function supabasePublicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  return publishableKey ? { url, publishableKey } : null;
}

export function requireSupabasePublicConfig() {
  const config = supabasePublicConfig();
  if (!config) {
    throw new Error("Supabase Auth is not configured. Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.");
  }
  return config;
}

export function requireSupabaseAdminConfig() {
  const publicConfig = requireSupabasePublicConfig();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error("Supabase server access is not configured. Set SUPABASE_SECRET_KEY.");
  }
  return { url: publicConfig.url, secretKey };
}
