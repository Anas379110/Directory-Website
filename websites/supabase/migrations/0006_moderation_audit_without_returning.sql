-- 0006_moderation_audit_without_returning.sql
-- موافقة المالك: wamid.HBgMMzUyNjgxNjA4MjU4FQIAEhggQUNGNjhFQzQ1QTkxQTIzREMxNzc5MkJGOTRGOUFFNTYA (2026-11-21 19:39:41, رد مباشر على مقترح b2)
-- بموافقة المالك 2026-11-21: إصلاح فجوة RETURNING على moderation_log.
-- INSERT ... RETURNING كان يتطلب امتياز SELECT على moderation_log (غير ممنوح عمدًا).
-- الحل بلا أي منح جديدة: توليد audit_id مسبقًا وإدراجه صراحة + التحقق بعدّ الصفوف.
-- عقد الإرجاع محفوظ: القيمة من UPDATE businesses ... RETURNING * كما كانت.

BEGIN;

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
  audit_id uuid := gen_random_uuid();
  audit_rows int;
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

  INSERT INTO public.moderation_log (id, business_id, admin_id, decision, reason)
    VALUES (audit_id, p_business_id, p_actor_id, p_decision, clean_reason);
  GET DIAGNOSTICS audit_rows = ROW_COUNT;
  IF audit_rows <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'PT500', MESSAGE = 'Audit record not persisted';
  END IF;

  RETURN pg_catalog.to_jsonb(target);
END;
$$;

COMMIT;
