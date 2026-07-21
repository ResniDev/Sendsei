-- Supabase Auth invokes the hook as supabase_auth_admin. That role has no
-- default USAGE on public, so EXECUTE alone is insufficient on hosted projects.
grant usage on schema public to supabase_auth_admin;

revoke all on function public.hook_allowlisted_google_signup(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.hook_allowlisted_google_signup(jsonb)
  to supabase_auth_admin;
