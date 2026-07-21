create or replace function public.hook_allowlisted_google_signup(event jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  signup_email text := lower(btrim(coalesce(event->'user'->>'email', '')));
  signup_provider text := lower(btrim(coalesce(event->'user'->'app_metadata'->>'provider', '')));
begin
  if signup_provider = 'google' and signup_email = any (array[
    'testing@devpost.com',
    'build-week-event@openai.com',
    'andresresnikowski@gmail.com',
    'olartgabo@gmail.com'
  ]::text[]) then
    return '{}'::jsonb;
  end if;

  return jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'This private preview is limited to invited Google accounts.'
    )
  );
end;
$$;

revoke all on function public.hook_allowlisted_google_signup(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.hook_allowlisted_google_signup(jsonb)
  to supabase_auth_admin;
