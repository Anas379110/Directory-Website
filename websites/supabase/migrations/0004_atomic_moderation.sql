-- Local-review migration only. Apply only after separate live-database approval.
-- One RPC transaction owns both moderation and its audit row. Errors propagate.
BEGIN;

CREATE FUNCTION public.moderate_business_atomic(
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
  -- EXECUTE is service_role-only; independently reject a forged/non-admin actor.
  IF current_user <> 'service_role' OR p_actor_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.users AS actor
    WHERE actor.id = p_actor_id
      AND actor.raw_app_meta_data ->> 'role' = 'admin'
  ) THEN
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

REVOKE ALL ON FUNCTION public.moderate_business_atomic(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moderate_business_atomic(uuid, uuid, text, text)
  TO service_role;

COMMIT;
