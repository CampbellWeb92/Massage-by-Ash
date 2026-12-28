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
