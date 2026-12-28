-- Massage by Ash: additive gallery setup. Run in the CURRENT schedule project.
-- Requires the existing public.is_schedule_admin() function.
begin;
create schema if not exists mba_fans_private;
revoke all on schema mba_fans_private from public, anon, authenticated;
grant usage on schema mba_fans_private to authenticated;

create table if not exists public.mba_fans_members (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^[1-9][0-9]{7,14}$'),
  name text not null check (char_length(name) between 1 and 100),
  expires_at timestamptz not null,
  bound_user_id uuid unique references auth.users(id) on delete set null,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists mba_fans_private.codes (
  member_id uuid primary key references public.mba_fans_members(id) on delete cascade,
  code_hash bytea not null,
  expires_at timestamptz not null
);
create table if not exists public.mba_fans_payments (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.mba_fans_members(id),
  amount integer not null default 150 check (amount = 150),
  paid_at timestamptz not null default now(),
  reference text not null check (length(reference) between 1 and 150),
  unique(reference)
);
create table if not exists public.mba_fans_photos (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  label text not null default 'Gallery photograph',
  sort_order integer not null default 0
);
alter table public.mba_fans_members enable row level security;
alter table public.mba_fans_payments enable row level security;
alter table public.mba_fans_photos enable row level security;
alter table mba_fans_private.codes enable row level security;
revoke all on public.mba_fans_members, public.mba_fans_payments, public.mba_fans_photos from public, anon, authenticated;
grant select on public.mba_fans_members, public.mba_fans_payments to authenticated;
grant select on public.mba_fans_photos to anon, authenticated;
grant insert, update, delete on public.mba_fans_photos to authenticated;
revoke all on mba_fans_private.codes from public, anon, authenticated;

drop policy if exists mba_fans_member_read on public.mba_fans_members;
create policy mba_fans_member_read on public.mba_fans_members for select to authenticated
using (public.is_schedule_admin() or bound_user_id = (select auth.uid()));
drop policy if exists mba_fans_payment_read on public.mba_fans_payments;
create policy mba_fans_payment_read on public.mba_fans_payments for select to authenticated using (public.is_schedule_admin());
drop policy if exists mba_fans_photo_read on public.mba_fans_photos;
create policy mba_fans_photo_read on public.mba_fans_photos for select to anon, authenticated using (true);
drop policy if exists mba_fans_photo_admin on public.mba_fans_photos;
create policy mba_fans_photo_admin on public.mba_fans_photos for all to authenticated using (public.is_schedule_admin()) with check (public.is_schedule_admin());

-- The only capability exposed to gallery visitors is redeeming a high-entropy one-time code.
-- Privileged functions are in a non-exposed schema, and check authenticated identity.
create or replace function mba_fans_private.issue(p_phone text, p_name text, p_action text, p_reference text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.mba_fans_members%rowtype; secret text; deadline timestamptz;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false') = 'true' or not coalesce(public.is_schedule_admin(),false) then raise exception 'Administrator access required'; end if;
  if p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' then raise exception 'Enter an international WhatsApp number'; end if;
  if p_action = 'approve' then
    if p_name is null or length(trim(p_name)) not between 1 and 100 then raise exception 'Customer name required'; end if;
    if p_reference is null or length(trim(p_reference)) not between 1 and 150 then raise exception 'Unique verified bank payment reference required'; end if;
    insert into public.mba_fans_members(phone,name,expires_at)
      values(p_phone,trim(p_name),now()+interval '30 days')
      on conflict(phone) do update set name=excluded.name,
        expires_at=greatest(now(),public.mba_fans_members.expires_at)+interval '30 days',
        revoked=false,bound_user_id=null
      returning * into m;
    insert into public.mba_fans_payments(member_id,reference) values(m.id,trim(p_reference));
  elsif p_action in ('reset','revoke') then
    select * into m from public.mba_fans_members where phone=p_phone for update;
    if not found then raise exception 'Member not found'; end if;
    if p_action='revoke' then
      update public.mba_fans_members set revoked=true, bound_user_id=null where id=m.id;
      delete from mba_fans_private.codes where member_id=m.id;
      return jsonb_build_object('revoked',true);
    end if;
    if m.revoked or m.expires_at<=now() then raise exception 'Membership inactive; approve a new payment first'; end if;
    update public.mba_fans_members set bound_user_id=null where id=m.id;
  else raise exception 'Invalid action';
  end if;
  secret := upper(substring(replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),1,24));
  deadline := least(m.expires_at, now()+interval '24 hours');
  insert into mba_fans_private.codes(member_id,code_hash,expires_at)
    values(m.id,sha256(convert_to(secret,'UTF8')),deadline)
    on conflict(member_id) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at;
  return jsonb_build_object('code',secret,'phone',m.phone,'name',m.name,'expires_at',m.expires_at,'code_expires_at',deadline);
end $$;

create or replace function mba_fans_private.redeem(p_phone text,p_code text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare m public.mba_fans_members%rowtype; c mba_fans_private.codes%rowtype; normalized text;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false') <> 'true' then raise exception 'Gallery login required'; end if;
  normalized := upper(regexp_replace(coalesce(p_code,''),'[[:space:]-]','','g'));
  if p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' or normalized !~ '^[A-F0-9]{24}$' then raise exception 'Invalid or expired access code'; end if;
  select * into m from public.mba_fans_members where phone=p_phone for update;
  if not found then raise exception 'Invalid or expired access code'; end if;
  select * into c from mba_fans_private.codes where member_id=m.id for update;
  if not found or c.expires_at<=now() or m.revoked or m.expires_at<=now() or c.code_hash<>sha256(convert_to(normalized,'UTF8')) then raise exception 'Invalid or expired access code'; end if;
  -- A session can only be bound to one membership.
  update public.mba_fans_members set bound_user_id=null where bound_user_id=auth.uid() and id<>m.id;
  update public.mba_fans_members set bound_user_id=auth.uid() where id=m.id;
  delete from mba_fans_private.codes where member_id=m.id;
  return m.expires_at;
end $$;
revoke all on function mba_fans_private.issue(text,text,text,text), mba_fans_private.redeem(text,text) from public,anon,authenticated;
grant execute on function mba_fans_private.issue(text,text,text,text), mba_fans_private.redeem(text,text) to authenticated;

create or replace function public.mba_fans_issue(p_phone text,p_name text,p_action text,p_reference text)
returns jsonb language sql security invoker set search_path = '' as $$
select mba_fans_private.issue(p_phone,p_name,p_action,p_reference);
$$;
create or replace function public.mba_fans_redeem(p_phone text,p_code text)
returns timestamptz language sql security invoker set search_path = '' as $$
select mba_fans_private.redeem(p_phone,p_code);
$$;
revoke all on function public.mba_fans_issue(text,text,text,text), public.mba_fans_redeem(text,text) from public,anon,authenticated;
grant execute on function public.mba_fans_issue(text,text,text,text), public.mba_fans_redeem(text,text) to authenticated;

-- Separate storage buckets. Upload only irreversibly blurred previews to the public bucket.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('mba-fans-preview','mba-fans-preview',true,1000000,array['image/webp']),
       ('mba-fans-private','mba-fans-private',false,5000000,array['image/webp'])
on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists mba_fans_storage_read on storage.objects;
create policy mba_fans_storage_read on storage.objects for select to authenticated using (
  bucket_id in ('mba-fans-preview','mba-fans-private') and (
    public.is_schedule_admin() or
    (bucket_id='mba-fans-private' and exists (
      select 1 from public.mba_fans_members m where m.bound_user_id=(select auth.uid()) and not m.revoked and m.expires_at>now()
    ))
  )
);
-- Restrictive policies also stop any existing broad storage policies from opening the private bucket.
drop policy if exists mba_fans_private_guard on storage.objects;
create policy mba_fans_private_guard on storage.objects as restrictive for select to authenticated using (
  bucket_id <> 'mba-fans-private' or public.is_schedule_admin() or exists (
    select 1 from public.mba_fans_members m where m.bound_user_id=(select auth.uid()) and not m.revoked and m.expires_at>now()
  )
);
drop policy if exists mba_fans_private_anon_guard on storage.objects;
create policy mba_fans_private_anon_guard on storage.objects as restrictive for select to anon using (bucket_id <> 'mba-fans-private');
drop policy if exists mba_fans_storage_insert on storage.objects;
create policy mba_fans_storage_insert on storage.objects for insert to authenticated with check (bucket_id in ('mba-fans-preview','mba-fans-private') and public.is_schedule_admin());
drop policy if exists mba_fans_storage_delete on storage.objects;
create policy mba_fans_storage_delete on storage.objects for delete to authenticated using (bucket_id in ('mba-fans-preview','mba-fans-private') and public.is_schedule_admin());
drop policy if exists mba_fans_storage_insert_guard on storage.objects;
create policy mba_fans_storage_insert_guard on storage.objects as restrictive for insert to authenticated with check (bucket_id not in ('mba-fans-preview','mba-fans-private') or public.is_schedule_admin());
drop policy if exists mba_fans_storage_update_guard on storage.objects;
create policy mba_fans_storage_update_guard on storage.objects as restrictive for update to authenticated using (bucket_id not in ('mba-fans-preview','mba-fans-private') or public.is_schedule_admin()) with check (bucket_id not in ('mba-fans-preview','mba-fans-private') or public.is_schedule_admin());
drop policy if exists mba_fans_storage_delete_guard on storage.objects;
create policy mba_fans_storage_delete_guard on storage.objects as restrictive for delete to authenticated using (bucket_id not in ('mba-fans-preview','mba-fans-private') or public.is_schedule_admin());
drop policy if exists mba_fans_storage_anon_insert_guard on storage.objects;
create policy mba_fans_storage_anon_insert_guard on storage.objects as restrictive for insert to anon with check (bucket_id not in ('mba-fans-preview','mba-fans-private'));
drop policy if exists mba_fans_storage_anon_update_guard on storage.objects;
create policy mba_fans_storage_anon_update_guard on storage.objects as restrictive for update to anon using (bucket_id not in ('mba-fans-preview','mba-fans-private')) with check (bucket_id not in ('mba-fans-preview','mba-fans-private'));
drop policy if exists mba_fans_storage_anon_delete_guard on storage.objects;
create policy mba_fans_storage_anon_delete_guard on storage.objects as restrictive for delete to anon using (bucket_id not in ('mba-fans-preview','mba-fans-private'));
commit;
