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
  amount integer not null default 100 check (amount in (100,150)),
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

-- The only capability exposed to gallery visitors is redeeming a high-entropy access code.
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
  deadline := m.expires_at;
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

-- V2: install secure server login and customer-request alerts.
-- Additive upgrade for an EXISTING Fans Gallery. No booking data or photos are deleted.
begin;
alter table public.mba_fans_payments drop constraint if exists mba_fans_payments_amount_check;
alter table public.mba_fans_payments alter column amount set default 100;
alter table public.mba_fans_payments add constraint mba_fans_payments_amount_check check (amount in (100,150));
-- Preserve all paid periods and extend existing, unconsumed codes to their paid expiry.
update mba_fans_private.codes c set expires_at=m.expires_at
from public.mba_fans_members m where m.id=c.member_id and not m.revoked and m.expires_at>now();

create table if not exists mba_fans_private.sessions (
  token_hash bytea primary key,
  member_id uuid not null references public.mba_fans_members(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists mba_fans_sessions_member on mba_fans_private.sessions(member_id);
alter table mba_fans_private.sessions enable row level security;
revoke all on mba_fans_private.sessions from public,anon,authenticated;
grant usage on schema mba_fans_private to service_role;

create table if not exists public.mba_fans_requests (
 id uuid primary key default gen_random_uuid(),
 kind text not null check (kind in ('payment','recovery')),
 name text not null check(length(name) between 1 and 100),
 phone text not null check(phone ~ '^[1-9][0-9]{7,14}$'),
 method text,
 reference text,
 amount integer not null default 100 check(amount=100),
 status text not null default 'pending' check(status in ('pending','approved','dismissed')),
 created_at timestamptz not null default now(),
 resolved_at timestamptz,
 check ((kind='payment' and method is not null and method in ('Instant EFT','PayShap') and reference is not null and length(reference) between 1 and 150) or (kind='recovery' and method is null and reference is null))
);
create unique index if not exists mba_fans_request_ref on public.mba_fans_requests(lower(reference)) where kind='payment';
create index if not exists mba_fans_requests_status on public.mba_fans_requests(status,created_at desc);
create index if not exists mba_fans_requests_phone on public.mba_fans_requests(phone,created_at desc);
alter table public.mba_fans_requests enable row level security;
revoke all on public.mba_fans_requests from public,anon,authenticated;
grant select on public.mba_fans_requests to authenticated;
grant update(status,resolved_at) on public.mba_fans_requests to authenticated;
drop policy if exists mba_fans_request_admin_read on public.mba_fans_requests;
create policy mba_fans_request_admin_read on public.mba_fans_requests for select to authenticated using (public.is_schedule_admin());
drop policy if exists mba_fans_request_admin_update on public.mba_fans_requests;
create policy mba_fans_request_admin_update on public.mba_fans_requests for update to authenticated using(public.is_schedule_admin()) with check(public.is_schedule_admin() and status in ('approved','dismissed'));

create or replace function mba_fans_private.issue(p_phone text,p_name text,p_action text,p_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.mba_fans_members%rowtype; secret text; ref text;
begin
 if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' or not coalesce(public.is_schedule_admin(),false) then raise exception 'Administrator access required'; end if;
 if p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' then raise exception 'Enter an international WhatsApp number'; end if;
 if p_action='approve' then
   if p_name is null or length(trim(p_name)) not between 1 and 100 then raise exception 'Customer name required'; end if;
   ref:=trim(p_reference);
   if ref is null or length(ref) not between 1 and 150 then raise exception 'Unique verified bank payment reference required'; end if;
   if exists(select 1 from public.mba_fans_payments where lower(reference)=lower(ref)) then raise exception 'This payment reference has already been approved'; end if;
   insert into public.mba_fans_members(phone,name,expires_at) values(p_phone,trim(p_name),now()+interval '30 days')
   on conflict(phone) do update set name=excluded.name,expires_at=greatest(now(),public.mba_fans_members.expires_at)+interval '30 days',revoked=false,bound_user_id=null returning * into m;
   insert into public.mba_fans_payments(member_id,amount,reference) values(m.id,100,ref);
   update public.mba_fans_requests set status='approved',resolved_at=now() where kind='payment' and status='pending' and phone=p_phone and lower(reference)=lower(ref);
 elsif p_action in ('reset','revoke') then
   select * into m from public.mba_fans_members where phone=p_phone for update;
   if not found then raise exception 'Member not found'; end if;
   if p_action='revoke' then
     update public.mba_fans_members set revoked=true,bound_user_id=null where id=m.id;
     delete from mba_fans_private.codes where member_id=m.id;
     delete from mba_fans_private.sessions where member_id=m.id;
     return jsonb_build_object('revoked',true);
   end if;
   if m.revoked or m.expires_at<=now() then raise exception 'Membership inactive; approve a new payment first'; end if;
   update public.mba_fans_members set bound_user_id=null where id=m.id;
   update public.mba_fans_requests set status='approved',resolved_at=now() where kind='recovery' and status='pending' and phone=p_phone;
 else raise exception 'Invalid action';
 end if;
 delete from mba_fans_private.sessions where member_id=m.id;
 secret:=upper(substring(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),1,24));
 insert into mba_fans_private.codes(member_id,code_hash,expires_at) values(m.id,sha256(convert_to(secret,'UTF8')),m.expires_at)
 on conflict(member_id) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at;
 return jsonb_build_object('code',secret,'phone',m.phone,'name',m.name,'expires_at',m.expires_at,'code_expires_at',m.expires_at);
end $$;

-- Legacy website clients can still redeem, but a successful code is never consumed.
create or replace function mba_fans_private.redeem(p_phone text,p_code text)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare m public.mba_fans_members%rowtype; c mba_fans_private.codes%rowtype; normalized text;
begin
 if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')<>'true' then raise exception 'Gallery login required'; end if;
 normalized:=upper(regexp_replace(coalesce(p_code,''),'[[:space:]-]','','g'));
 if p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' or normalized !~ '^[A-F0-9]{24}$' then raise exception 'Invalid or expired access code'; end if;
 select * into m from public.mba_fans_members where phone=p_phone for update;
 if not found then raise exception 'Invalid or expired access code'; end if;
 select * into c from mba_fans_private.codes where member_id=m.id;
 if not found or c.expires_at<=now() or m.revoked or m.expires_at<=now() or c.code_hash<>sha256(convert_to(normalized,'UTF8')) then raise exception 'Invalid or expired access code'; end if;
 update public.mba_fans_members set bound_user_id=null where bound_user_id=auth.uid() and id<>m.id;
 update public.mba_fans_members set bound_user_id=auth.uid() where id=m.id;
 return m.expires_at;
end $$;

-- Only the protected Edge Function (service_role) may exchange a code or validate a token.
create or replace function mba_fans_private.login(p_phone text,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.mba_fans_members%rowtype; c mba_fans_private.codes%rowtype; tok text; normalized text;
begin
 normalized:=upper(regexp_replace(coalesce(p_code,''),'[[:space:]-]','','g'));
 if p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' or normalized !~ '^[A-F0-9]{24}$' then return null; end if;
 select * into m from public.mba_fans_members where phone=p_phone for update;
 if not found or m.revoked or m.expires_at<=now() then return null; end if;
 select * into c from mba_fans_private.codes where member_id=m.id;
 if not found or c.expires_at<=now() or c.code_hash<>sha256(convert_to(normalized,'UTF8')) then return null; end if;
 tok:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 delete from mba_fans_private.sessions where member_id=m.id and expires_at<=now();
 -- Cap the number of concurrent browser sessions. The code remains usable until expiry.
 delete from mba_fans_private.sessions where token_hash in (select token_hash from mba_fans_private.sessions where member_id=m.id order by created_at desc offset 4);
 insert into mba_fans_private.sessions(token_hash,member_id,expires_at) values(sha256(convert_to(tok,'UTF8')),m.id,m.expires_at);
 return jsonb_build_object('token',tok,'expires_at',m.expires_at);
end $$;
create or replace function mba_fans_private.session_expiry(p_token text)
returns timestamptz language sql stable security definer set search_path='' as $$
 select least(s.expires_at,m.expires_at) from mba_fans_private.sessions s join public.mba_fans_members m on m.id=s.member_id
 where p_token ~ '^[a-f0-9]{64}$' and s.token_hash=sha256(convert_to(p_token,'UTF8')) and not m.revoked and s.expires_at>now() and m.expires_at>now()
$$;
create or replace function mba_fans_private.logout(p_token text)
returns void language sql security definer set search_path='' as $$
 delete from mba_fans_private.sessions where p_token ~ '^[a-f0-9]{64}$' and token_hash=sha256(convert_to(p_token,'UTF8'))
$$;

-- Public request submissions go through the Edge Function. No visitor can read requests.
create or replace function mba_fans_private.request(p_kind text,p_name text,p_phone text,p_method text,p_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r uuid; ref text:=trim(p_reference);
begin
 if p_kind is null or p_kind not in ('payment','recovery') or p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' or p_name is null or length(trim(p_name)) not between 1 and 100 then raise exception 'Invalid request details'; end if;
 if p_kind='payment' and (p_method is null or p_method not in ('Instant EFT','PayShap') or ref is null or length(ref) not between 1 and 150) then raise exception 'Enter a valid payment method and reference'; end if;
 if p_kind='payment' and (exists(select 1 from public.mba_fans_requests where kind='payment' and lower(reference)=lower(ref)) or exists(select 1 from public.mba_fans_payments where lower(reference)=lower(ref))) then return jsonb_build_object('received',true); end if;
 if p_kind='recovery' and exists(select 1 from public.mba_fans_requests where kind='recovery' and phone=p_phone and status='pending' and created_at>now()-interval '1 hour') then return jsonb_build_object('received',true); end if;
 if (select count(*) from public.mba_fans_requests where phone=p_phone and created_at>now()-interval '1 day')>=5 then raise exception 'Too many requests. Please contact Ash via WhatsApp'; end if;
 if (select count(*) from public.mba_fans_requests where created_at>now()-interval '1 hour')>=60 then raise exception 'Too many requests. Please contact Ash via WhatsApp'; end if;
 insert into public.mba_fans_requests(kind,name,phone,method,reference) values(p_kind,trim(p_name),p_phone,case when p_kind='payment' then p_method end,case when p_kind='payment' then ref end)
 on conflict do nothing returning id into r;
 return jsonb_build_object('received',true);
end $$;

-- Reuse the existing protected reminder delivery system; a one-use server ticket,
-- not a public webhook secret, triggers background Web Push. In-app alerts still work
-- if the existing sender or pg_net is unavailable.
create or replace function mba_fans_private.notify_request()
returns trigger language plpgsql security definer set search_path='' as $$
declare dispatch_ticket uuid;
begin
 if to_regclass('public.ash_dispatch') is not null and exists(select 1 from pg_extension where extname='pg_net') then
   begin
     insert into public.ash_dispatch(category,body) values('fans',case when new.kind='recovery' then 'A gallery access-code recovery request has arrived.' else 'A new R100 Fans Gallery payment request has arrived.' end) returning ticket into dispatch_ticket;
     perform net.http_post(url:='https://cpvykiumvbzwbmwwfyba.supabase.co/functions/v1/send-booking-push',body:=jsonb_build_object('type','ASH_REMINDER','ticket',dispatch_ticket::text),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
   exception when others then
     -- A failed notification must not lose a customer request.
     raise warning 'Fans Gallery push dispatch could not be queued';
   end;
 end if;
 return new;
end $$;
revoke all on function mba_fans_private.notify_request() from public,anon,authenticated;
drop trigger if exists mba_fans_request_push on public.mba_fans_requests;
create trigger mba_fans_request_push after insert on public.mba_fans_requests for each row execute function mba_fans_private.notify_request();

create or replace function public.mba_fans_edge_login(p_phone text,p_code text) returns jsonb language sql security invoker set search_path='' as $$select mba_fans_private.login(p_phone,p_code)$$;
create or replace function public.mba_fans_edge_session(p_token text) returns timestamptz language sql security invoker set search_path='' as $$select mba_fans_private.session_expiry(p_token)$$;
create or replace function public.mba_fans_edge_logout(p_token text) returns void language sql security invoker set search_path='' as $$select mba_fans_private.logout(p_token)$$;
create or replace function public.mba_fans_edge_request(p_kind text,p_name text,p_phone text,p_method text,p_reference text) returns jsonb language sql security invoker set search_path='' as $$select mba_fans_private.request(p_kind,p_name,p_phone,p_method,p_reference)$$;
revoke all on function mba_fans_private.login(text,text),mba_fans_private.session_expiry(text),mba_fans_private.logout(text),mba_fans_private.request(text,text,text,text,text),public.mba_fans_edge_login(text,text),public.mba_fans_edge_session(text),public.mba_fans_edge_logout(text),public.mba_fans_edge_request(text,text,text,text,text) from public,anon,authenticated;
grant execute on function mba_fans_private.login(text,text),mba_fans_private.session_expiry(text),mba_fans_private.logout(text),mba_fans_private.request(text,text,text,text,text),public.mba_fans_edge_login(text,text),public.mba_fans_edge_session(text),public.mba_fans_edge_logout(text),public.mba_fans_edge_request(text,text,text,text,text) to service_role;
-- Direct API exposure explicitly enabled for server role; visitors retain no grants.
grant select on public.mba_fans_photos to service_role;
do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='mba_fans_requests') then
   alter publication supabase_realtime add table public.mba_fans_requests;
 end if;
end $$;
commit;
-- Gallery v3. Safe additive update: renewed/revoked members, delete member,
-- and R100 approval. Preserve every existing payment and photo.
begin;
alter table public.mba_fans_payments alter column amount set default 100;
-- Retain the receipt and accounting total even after de-registering a member.
alter table public.mba_fans_payments alter column member_id drop not null;
alter table public.mba_fans_payments drop constraint if exists mba_fans_payments_member_id_fkey;
alter table public.mba_fans_payments add constraint mba_fans_payments_member_id_fkey
  foreign key(member_id) references public.mba_fans_members(id) on delete set null;

create or replace function mba_fans_private.manage(
  p_phone text,p_name text,p_action text,p_reference text,p_member_id uuid,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.mba_fans_members%rowtype; q public.mba_fans_requests%rowtype;
        secret text; ref text; member_found boolean;
begin
 if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')='true'
 or not coalesce(public.is_schedule_admin(),false) then
   raise exception 'Administrator access required';
 end if;
 if p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' then
   raise exception 'Enter an international WhatsApp number';
 end if;
 if p_action is null or p_action not in ('approve','renew','restore','reset','revoke','delete') then
   raise exception 'Invalid action';
 end if;

 -- Serialize all operations for a number, including new members.
 perform pg_advisory_xact_lock(hashtextextended('mba-fans-phone:'||p_phone,0));
 select * into m from public.mba_fans_members where phone=p_phone for update;
 member_found:=found;
 if p_member_id is not null and (not member_found or m.id<>p_member_id) then
   raise exception 'This member has changed. Refresh the member list and try again';
 end if;
 if p_action<>'approve' and not member_found then raise exception 'Member not found'; end if;
 if p_request_id is not null then
   select * into q from public.mba_fans_requests where id=p_request_id for update;
   if not found or q.phone<>p_phone or q.status<>'pending'
     or (p_action in ('approve','renew') and q.kind<>'payment')
     or (p_action in ('reset','restore') and q.kind<>'recovery')
     or p_action in ('revoke','delete') then
       raise exception 'That request is no longer pending for this member. Refresh and retry';
   end if;
 end if;

 if p_action in ('approve','renew') then
   if p_name is null or length(trim(p_name)) not between 1 and 100 then raise exception 'Customer name required'; end if;
   ref:=trim(p_reference);
   if ref is null or length(ref) not between 1 and 150 then
     raise exception 'Enter the unique bank transaction ID for the new R100 payment';
   end if;
   perform pg_advisory_xact_lock(hashtextextended('mba-fans-payment:'||lower(ref),0));
   if exists(select 1 from public.mba_fans_payments where lower(trim(reference))=lower(ref)) then
     raise exception 'This transaction has already been approved. Use the unique bank transaction ID for a NEW payment; to restore an unexpired revoked membership, use Restore access instead';
   end if;
   if member_found then
     update public.mba_fans_members
       set name=trim(p_name),
           expires_at=case when revoked or expires_at<=now() then now()+interval '30 days'
                           else expires_at+interval '30 days' end,
           revoked=false,bound_user_id=null
       where id=m.id returning * into m;
   else
     insert into public.mba_fans_members(phone,name,expires_at)
       values(p_phone,trim(p_name),now()+interval '30 days') returning * into m;
   end if;
   insert into public.mba_fans_payments(member_id,amount,reference) values(m.id,100,ref);
   update public.mba_fans_requests set status='approved',resolved_at=now()
     where kind='payment' and status='pending' and phone=p_phone
       and (id=p_request_id or lower(trim(reference))=lower(ref));
 elsif p_action='delete' then
   -- Cascading member FK removes hashed codes and browser sessions; payments remain.
   -- Close old pending requests so a deleted member is not accidentally reactivated.
   update public.mba_fans_requests set status='dismissed',resolved_at=now()
     where phone=p_phone and status='pending';
   delete from public.mba_fans_members where id=m.id;
   return jsonb_build_object('deleted',true);
 elsif p_action='revoke' then
   update public.mba_fans_members set revoked=true,bound_user_id=null where id=m.id;
   delete from mba_fans_private.codes where member_id=m.id;
   delete from mba_fans_private.sessions where member_id=m.id;
   return jsonb_build_object('revoked',true);
 elsif p_action='restore' then
   if not m.revoked then raise exception 'This membership is not revoked; use Reset access code instead'; end if;
   if m.expires_at<=now() then raise exception 'The paid period has expired. Verify a new R100 payment and renew'; end if;
   update public.mba_fans_members set revoked=false,bound_user_id=null where id=m.id returning * into m;
   -- Restore the remaining paid period without recording or charging another payment.
   update public.mba_fans_requests set status='approved',resolved_at=now()
     where kind='recovery' and status='pending' and phone=p_phone;
 elsif p_action='reset' then
   if m.revoked then raise exception 'Membership revoked. Use Restore access or Renew R100'; end if;
   if m.expires_at<=now() then raise exception 'Membership expired. Verify a new R100 payment and renew'; end if;
   update public.mba_fans_members set bound_user_id=null where id=m.id;
   update public.mba_fans_requests set status='approved',resolved_at=now()
     where kind='recovery' and status='pending' and phone=p_phone;
 end if;

 delete from mba_fans_private.sessions where member_id=m.id;
 secret:=upper(substring(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),1,24));
 insert into mba_fans_private.codes(member_id,code_hash,expires_at)
 values(m.id,sha256(convert_to(secret,'UTF8')),m.expires_at)
 on conflict(member_id) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at;
 return jsonb_build_object('code',secret,'phone',m.phone,'name',m.name,'expires_at',m.expires_at,'code_expires_at',m.expires_at,
    'action',p_action,'payment_recorded',p_action in ('approve','renew'));
end $$;
revoke all on function mba_fans_private.manage(text,text,text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function mba_fans_private.manage(text,text,text,text,uuid,uuid) to authenticated;

-- Preserve compatibility with the old schedule app; renewal/reactivation rules still apply.
create or replace function mba_fans_private.issue(p_phone text,p_name text,p_action text,p_reference text)
returns jsonb language sql security definer set search_path='' as $$
 select mba_fans_private.manage(p_phone,p_name,p_action,p_reference,null,null);
$$;
create or replace function public.mba_fans_manage(p_phone text,p_name text,p_action text,p_reference text,p_member_id uuid,p_request_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select mba_fans_private.manage(p_phone,p_name,p_action,p_reference,p_member_id,p_request_id);
$$;
revoke all on function public.mba_fans_manage(text,text,text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.mba_fans_manage(text,text,text,text,uuid,uuid) to authenticated;
commit;
