-- Soulleak Cloud password recovery: run this once in Supabase -> SQL Editor -> New query -> Run. It is safe to run again.
--
-- Soulleak accounts have no email, so a forgotten password is reset with a recovery code instead. A code works once,
-- and only its SHA-256 is stored (codes are 100 random bits, so the hash can't be guessed back).
-- To remove the feature: drop both functions and the table below. Accounts and libraries are not affected.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.soulleak_recovery (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  code_hash  bytea not null,
  created_at timestamptz not null default now()
);

-- No policies on purpose: only the two functions below can touch this table.
alter table public.soulleak_recovery enable row level security;
revoke all on public.soulleak_recovery from public, anon, authenticated;

-- Makes a new code for a user and forgets the old one. Internal: the app can't call it.
create or replace function public.soulleak_issue_code(p_user uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; -- 32 characters, without 0/O and 1/I
  bytes bytea := extensions.gen_random_bytes(20);
  code text := '';
begin
  for i in 0..19 loop
    code := code || substr(alphabet, (get_byte(bytes, i) & 31) + 1, 1);
  end loop;
  insert into public.soulleak_recovery (user_id, code_hash) values (p_user, sha256(convert_to(code, 'UTF8')))
    on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now();
  return code;
end $$;

-- Signed in: get a new recovery code.
create or replace function public.soulleak_new_recovery_code() returns text
language plpgsql security definer set search_path = '' as $$
begin
  -- An access token outlives its session by up to an hour. Without this check, a PC signed out by a password reset
  -- could still make itself a code and take the account back.
  if auth.uid() is null or not exists (
    select 1 from auth.sessions s where s.user_id = auth.uid() and s.id::text = auth.jwt() ->> 'session_id'
  ) then
    raise exception 'Session expired' using errcode = '28000';
  end if;
  return public.soulleak_issue_code(auth.uid());
end $$;

-- Signed out: swap a recovery code for a new password. Returns the next code, or null when the username or code is wrong.
create or replace function public.soulleak_reset_password(p_username text, p_code text, p_password text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid;
begin
  if p_password is null or length(p_password) < 6 or octet_length(p_password) > 72 then
    raise exception 'Password should be at least 6 characters' using errcode = '22023';
  end if;
  -- Deleting the row is what makes a code work only once, even if it is sent twice at the same moment.
  delete from public.soulleak_recovery r using auth.users u
   where u.id = r.user_id
     and u.email = lower(trim(p_username)) || '@soulleak.local'
     and r.code_hash = sha256(convert_to(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'UTF8'))
  returning r.user_id into uid;
  if uid is null then return null; end if;

  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() where id = uid;
  delete from auth.sessions where user_id = uid; -- signs out every PC (their refresh tokens go with it)
  return public.soulleak_issue_code(uid);
end $$;

revoke all on function public.soulleak_issue_code(uuid)                 from public, anon, authenticated;
revoke all on function public.soulleak_new_recovery_code()              from public, anon, authenticated;
revoke all on function public.soulleak_reset_password(text, text, text) from public, anon, authenticated;
grant execute on function public.soulleak_new_recovery_code()              to authenticated;
grant execute on function public.soulleak_reset_password(text, text, text) to anon, authenticated;

-- Make the API see the new functions right away.
notify pgrst, 'reload schema';
