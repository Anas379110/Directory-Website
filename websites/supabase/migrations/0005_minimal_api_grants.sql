-- 0005_minimal_api_grants.sql
-- موافقة المالك: wamid.HBgMMzUyNjgxNjA4MjU4FQIAEhggQUMyMUU0RDc3RDkxNzQyNUU3ODU4OURENDJBRjIxQkQA (2026-11-21 19:36:23, رد مباشر على مقترح 0005)
-- إصلاح العيبين اللذين كشفهما الاختبار السلوكي الحي 2026-11-21 (بموافقة المالك):
-- D1: لا امتيازات جداول لأي دور API (كل طلبات PostgREST كانت تفشل 42501 قبل RLS).
-- D2: دالة الإشراف SECURITY INVOKER تقرأ auth.users ولا يملك service_role SELECT عليها.
-- المبدأ: أقل امتيازات مطابقة لعمليات التطبيق الفعلية والسياسات؛ لا DELETE؛
-- لا قراءة API لـ moderation_log؛ لا منح على auth.users؛ لا رفع DEFINER لدالة الإشراف كاملة.

BEGIN;

-- === D1: امتيازات دنيا لكل دور ===
-- anon: قراءة عامة فقط (المعتمد يضبطه RLS)
grant select on public.categories to anon, authenticated;
grant select on public.businesses to anon, authenticated;
grant select on public.reviews to anon, authenticated;
-- authenticated: عمليات المالك/المستخدم فقط
grant insert, update on public.businesses to authenticated;
grant insert on public.reviews to authenticated;
-- service_role: مسارات app/api/admin فقط — طابور الإشراف + كتابات دالة الإشراف (invoker)
grant select, update on public.businesses to service_role;
grant insert on public.moderation_log to service_role;

-- === D2: مساعد محدود للتحقق من دور المدير ===
create or replace function public.is_admin(p_actor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where id = p_actor_id
      and raw_app_meta_data ->> 'role' = 'admin'
  );
$$;

revoke all on function public.is_admin(uuid) from public, anon, authenticated;
grant execute on function public.is_admin(uuid) to service_role;

-- دالة الإشراف: نفس المنطق، لكن الفحص عبر المساعد (تبقى SECURITY INVOKER)
create or replace function public.moderate_business_atomic(
  p_business_id uuid,
  p_actor_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  target public.businesses%ROWTYPE;
  audit_id uuid;
  clean_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
BEGIN
  IF current_user <> 'service_role' OR p_actor_id IS NULL OR NOT public.is_admin(p_actor_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'Moderation forbidden';
  END IF;

  IF p_business_id IS NULL OR p_decision IS NULL
     OR p_decision NOT IN ('approved', 'rejected')
     OR (p_decision = 'rejected' AND clean_reason IS NULL)
     OR (clean_reason IS NOT NULL AND pg_catalog.char_length(clean_reason) NOT BETWEEN 3 AND 500)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'PT400', MESSAGE = 'Invalid moderation decision';
  END IF;

  SELECT * INTO target FROM public.businesses
    WHERE id = p_business_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'PT404', MESSAGE = 'Business not found';
  END IF;
  IF target.status <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'Business already moderated';
  END IF;

  UPDATE public.businesses SET
    status = p_decision,
    rejection_reason = clean_reason,
    updated_at = pg_catalog.now()
  WHERE id = p_business_id
  RETURNING * INTO target;

  INSERT INTO public.moderation_log (business_id, admin_id, decision, reason)
    VALUES (p_business_id, p_actor_id, p_decision, clean_reason)
    RETURNING id INTO audit_id;
  IF audit_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'PT500', MESSAGE = 'Audit record not persisted';
  END IF;

  RETURN pg_catalog.to_jsonb(target);
END;
$$;

COMMIT;
