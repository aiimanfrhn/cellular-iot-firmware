-- Automatic cloud backup for Embedded C Trainer, no sign-in.
--
-- Each browser has a random backup code (24 characters, about 120 bits). The
-- table stores only a SHA-256 hash of that code next to the backup, and the
-- browser can reach it only through the two functions below: the table itself
-- is closed to anon and authenticated, so nobody can list or read other
-- people's backups. Anyone who has a code can load and overwrite that backup.
--
-- Run this whole file in the Supabase SQL editor. It is safe to run again.

create table if not exists public.embedded_c_trainer_backups (
  code_hash  text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.embedded_c_trainer_backups enable row level security;
revoke all on public.embedded_c_trainer_backups from anon, authenticated;

create or replace function public.trainer_backup_save(p_code text, p_data jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_at timestamptz := now();
begin
  if p_code is null or p_code !~ '^[A-Z2-9]{4}(-[A-Z2-9]{4}){5}$' then
    raise exception 'invalid backup code';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or p_data->>'app' <> 'embedded-c-trainer' then
    raise exception 'not a trainer backup';
  end if;
  if octet_length(p_data::text) > 2000000 then
    raise exception 'backup is larger than 2 MB';
  end if;
  insert into public.embedded_c_trainer_backups (code_hash, data, updated_at)
  values (encode(sha256(convert_to(p_code, 'UTF8')), 'hex'), p_data, saved_at)
  on conflict (code_hash) do update set data = excluded.data, updated_at = excluded.updated_at;
  return saved_at;
end;
$$;

create or replace function public.trainer_backup_load(p_code text)
returns table (data jsonb, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.data, b.updated_at
  from public.embedded_c_trainer_backups b
  where p_code ~ '^[A-Z2-9]{4}(-[A-Z2-9]{4}){5}$'
    and b.code_hash = encode(sha256(convert_to(p_code, 'UTF8')), 'hex');
$$;

revoke all on function public.trainer_backup_save(text, jsonb) from public;
revoke all on function public.trainer_backup_load(text) from public;
grant execute on function public.trainer_backup_save(text, jsonb) to anon, authenticated;
grant execute on function public.trainer_backup_load(text) to anon, authenticated;

-- The sign-in version used embedded_c_trainer_progress and
-- embedded_c_trainer_submissions. Nothing reads them any more. Once you no
-- longer need the data in them, you can remove them:
--   drop table if exists public.embedded_c_trainer_submissions;
--   drop table if exists public.embedded_c_trainer_progress;
