-- 0007_review_moderation.sql
-- موافقة المالك: wamid.HBgMMzUyNjgxNjA4MjU4FQIAEhggQUNBQjE0QkRENERGNEU5MDk5MTgyREYyRDczNEEzMjEA (2026-11-21 20:47:45، رد مباشر على المقترح الموحّد)
-- إشراف التقييمات: مرجع تدقيق + دالة ذرية + امتيازات دنيا، بنفس عقد 0006 المُصلَّح.
-- إضافة غير هدامة: لا حذف ولا تعديل بيانات، ولا تغيير في سياسات RLS.

BEGIN;

-- (أ) مرجع التقييم في سجل التدقيق (nullable — صفوف إشراف الشركات القائمة تبقى صالحة)
alter table public.moderation_log
  add column if not exists review_id uuid references public.reviews(id);

-- (ب) امتيازات دنيا لـservice_role على reviews — لمسارَي الإشراف app/api/admin/reviews* فقط
-- (مطابق لمنح businesses في 0005؛ لا insert/delete — الإدراج يبقى لـauthenticated عبر RLS)
grant select, update on public.reviews to service_role;

-- (ج) دالة الإشراف الذرية على التقييمات
-- العقد: SECURITY INVOKER + فحص current_user وis_admin؛ قفل الصف FOR UPDATE (تزامن آمن)؛
-- رفض يتطلب سببًا 3-500؛ الانتقال من pending فقط (PT409 عند التكرار)؛
-- التحديث وسجل التدقيق في معاملة واحدة — يقعان معًا أو لا يقعان.
create or replace function public.moderate_review_atomic(
  p_review_id uuid,
  p_actor_id uuid,
  p_decision text,
  p_reason text default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.reviews%rowtype;
  audit_id uuid := gen_random_uuid();
  audit_rows int;
  clean_reason text := nullif(pg_catalog.btrim(p_reason), '');
begin
  if current_user <> 'service_role' or p_actor_id is null or not public.is_admin(p_actor_id) then
    raise exception using errcode = 'PT403', message = 'Moderation forbidden';
  end if;

  if p_review_id is null or p_decision is null
     or p_decision not in ('approved', 'rejected')
     or (p_decision = 'rejected' and clean_reason is null)
     or (clean_reason is not null and pg_catalog.char_length(clean_reason) not between 3 and 500)
  then
    raise exception using errcode = 'PT400', message = 'Invalid moderation decision';
  end if;

  select * into target from public.reviews
    where id = p_review_id for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Review not found';
  end if;
  if target.status <> 'pending' then
    raise exception using errcode = 'PT409', message = 'Review already moderated';
  end if;

  update public.reviews set
    status = p_decision
  where id = p_review_id
  returning * into target;

  insert into public.moderation_log (id, business_id, review_id, admin_id, decision, reason)
    values (audit_id, target.business_id, target.id, p_actor_id, p_decision, clean_reason);
  get diagnostics audit_rows = row_count;
  if audit_rows <> 1 then
    raise exception using errcode = 'PT500', message = 'Audit record not persisted';
  end if;

  return pg_catalog.to_jsonb(target);
end;
$$;

revoke all on function public.moderate_review_atomic(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.moderate_review_atomic(uuid, uuid, text, text)
  to service_role;

COMMIT;
