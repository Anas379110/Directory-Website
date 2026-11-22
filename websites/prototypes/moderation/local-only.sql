-- LOCAL PROPOSAL ONLY. Not approved for the live database.
-- Separate moderator role. Existing writer and service_role functions stay unchanged.
BEGIN;
CREATE ROLE directory_app_moderator NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT directory_app_moderator TO directory_app_runtime WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
DO $$ BEGIN
 IF pg_catalog.has_schema_privilege('directory_app_moderator','public','CREATE') THEN
  RAISE EXCEPTION 'Unexpected inherited public-schema CREATE; review before applying';
 END IF;
END $$;
GRANT USAGE ON SCHEMA public, directory_internal TO directory_app_moderator;
GRANT EXECUTE ON FUNCTION public.is_admin(uuid) TO directory_app_moderator;
GRANT SELECT ON public.businesses, public.reviews TO directory_app_moderator;
GRANT UPDATE (status, rejection_reason, updated_at) ON public.businesses TO directory_app_moderator;
GRANT UPDATE (status) ON public.reviews TO directory_app_moderator;

CREATE POLICY directory_moderator_business_read_boundary ON public.businesses AS RESTRICTIVE FOR SELECT TO directory_app_moderator
USING ((SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid)));
CREATE POLICY directory_moderator_review_read_boundary ON public.reviews AS RESTRICTIVE FOR SELECT TO directory_app_moderator
USING ((SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid)));
CREATE POLICY directory_moderator_business_read ON public.businesses FOR SELECT TO directory_app_moderator
USING ((SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid)));
CREATE POLICY directory_moderator_review_read ON public.reviews FOR SELECT TO directory_app_moderator
USING ((SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid)));
CREATE POLICY directory_moderator_business_update_allow ON public.businesses FOR UPDATE TO directory_app_moderator USING (true) WITH CHECK (true);
CREATE POLICY directory_moderator_review_update_allow ON public.reviews FOR UPDATE TO directory_app_moderator USING (true) WITH CHECK (true);
CREATE POLICY directory_moderator_business_update ON public.businesses AS RESTRICTIVE FOR UPDATE TO directory_app_moderator
USING (status = 'pending' AND (SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid)))
WITH CHECK (status IN ('approved', 'rejected') AND (SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid))
 AND ((status = 'rejected' AND pg_catalog.char_length(pg_catalog.btrim(rejection_reason)) BETWEEN 3 AND 500)
 OR (status = 'approved' AND (rejection_reason IS NULL OR pg_catalog.char_length(pg_catalog.btrim(rejection_reason)) BETWEEN 3 AND 500))));
CREATE POLICY directory_moderator_review_update ON public.reviews AS RESTRICTIVE FOR UPDATE TO directory_app_moderator
USING (status = 'pending' AND (SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid)))
WITH CHECK (status IN ('approved', 'rejected') AND (SELECT public.is_admin(NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid)));

-- Narrow definer: the trigger can only append the audit row for its own status transition.
-- It does not grant table writes to callers, accept arbitrary table names, or expose auth rows.
CREATE FUNCTION directory_internal.audit_moderator_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 actor uuid;
 reason text;
 audit_rows integer;
BEGIN
 IF pg_catalog.current_setting('role', true) IS DISTINCT FROM 'directory_app_moderator' THEN RETURN NEW; END IF;
 IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME NOT IN ('businesses', 'reviews') OR TG_OP <> 'UPDATE'
    OR OLD.status <> 'pending' OR NEW.status NOT IN ('approved', 'rejected') THEN
  RAISE EXCEPTION USING ERRCODE='PT403', MESSAGE='Moderation transition forbidden';
 END IF;
 actor := NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid;
 IF actor IS NULL OR NOT public.is_admin(actor) THEN
  RAISE EXCEPTION USING ERRCODE='PT403', MESSAGE='Moderation forbidden';
 END IF;
 IF TG_TABLE_NAME = 'businesses' THEN reason := NULLIF(pg_catalog.btrim(NEW.rejection_reason), '');
 ELSE reason := NULLIF(pg_catalog.btrim(pg_catalog.current_setting('directory.moderation.reason', true)), ''); END IF;
 IF (NEW.status = 'rejected' AND reason IS NULL) OR (reason IS NOT NULL AND pg_catalog.char_length(reason) NOT BETWEEN 3 AND 500) THEN
  RAISE EXCEPTION USING ERRCODE='PT400', MESSAGE='Invalid moderation reason';
 END IF;
 IF TG_TABLE_NAME = 'businesses' THEN
  INSERT INTO public.moderation_log (id,business_id,admin_id,decision,reason)
   VALUES (pg_catalog.gen_random_uuid(),NEW.id,actor,NEW.status,reason);
 ELSE
  INSERT INTO public.moderation_log (id,business_id,review_id,admin_id,decision,reason)
   VALUES (pg_catalog.gen_random_uuid(),NEW.business_id,NEW.id,actor,NEW.status,reason);
 END IF;
 GET DIAGNOSTICS audit_rows = ROW_COUNT;
 IF audit_rows <> 1 THEN RAISE EXCEPTION USING ERRCODE='PT500', MESSAGE='Audit record not persisted'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION directory_internal.audit_moderator_transition() FROM PUBLIC, anon, authenticated, directory_app_runtime, directory_app_writer, directory_app_moderator;
CREATE TRIGGER directory_business_moderator_audit AFTER UPDATE OF status ON public.businesses
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION directory_internal.audit_moderator_transition();
CREATE TRIGGER directory_review_moderator_audit AFTER UPDATE OF status ON public.reviews
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION directory_internal.audit_moderator_transition();

CREATE FUNCTION directory_internal.moderate_business_limited(p_id uuid, p_actor uuid, p_decision text, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE target public.businesses%ROWTYPE; clean_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
BEGIN
 IF current_user <> 'directory_app_moderator' OR p_actor IS NULL
  OR p_actor IS DISTINCT FROM NULLIF(pg_catalog.current_setting('request.jwt.claim.sub',true),'')::uuid
  OR NOT public.is_admin(p_actor) THEN RAISE EXCEPTION USING ERRCODE='PT403',MESSAGE='Moderation forbidden'; END IF;
 IF p_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected')
  OR (p_decision='rejected' AND clean_reason IS NULL)
  OR (clean_reason IS NOT NULL AND pg_catalog.char_length(clean_reason) NOT BETWEEN 3 AND 500)
 THEN RAISE EXCEPTION USING ERRCODE='PT400',MESSAGE='Invalid moderation decision'; END IF;
 SELECT * INTO target FROM public.businesses WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='PT404',MESSAGE='Business not found'; END IF;
 IF target.status <> 'pending' THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Business already moderated'; END IF;
 SELECT * INTO target FROM public.businesses WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR target.status <> 'pending' THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Business already moderated'; END IF;
 UPDATE public.businesses SET status=p_decision,rejection_reason=clean_reason,updated_at=pg_catalog.now() WHERE id=p_id RETURNING * INTO target;
 RETURN pg_catalog.to_jsonb(target);
END;
$$;
CREATE FUNCTION directory_internal.moderate_review_limited(p_id uuid, p_actor uuid, p_decision text, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE target public.reviews%ROWTYPE; clean_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
BEGIN
 IF current_user <> 'directory_app_moderator' OR p_actor IS NULL
  OR p_actor IS DISTINCT FROM NULLIF(pg_catalog.current_setting('request.jwt.claim.sub',true),'')::uuid
  OR NOT public.is_admin(p_actor) THEN RAISE EXCEPTION USING ERRCODE='PT403',MESSAGE='Moderation forbidden'; END IF;
 IF p_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected')
  OR (p_decision='rejected' AND clean_reason IS NULL)
  OR (clean_reason IS NOT NULL AND pg_catalog.char_length(clean_reason) NOT BETWEEN 3 AND 500)
 THEN RAISE EXCEPTION USING ERRCODE='PT400',MESSAGE='Invalid moderation decision'; END IF;
 SELECT * INTO target FROM public.reviews WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='PT404',MESSAGE='Review not found'; END IF;
 IF target.status <> 'pending' THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Review already moderated'; END IF;
 SELECT * INTO target FROM public.reviews WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR target.status <> 'pending' THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Review already moderated'; END IF;
 PERFORM pg_catalog.set_config('directory.moderation.reason',COALESCE(clean_reason,''),true);
 UPDATE public.reviews SET status=p_decision WHERE id=p_id RETURNING * INTO target;
 RETURN pg_catalog.to_jsonb(target);
END;
$$;
REVOKE ALL ON FUNCTION directory_internal.moderate_business_limited(uuid,uuid,text,text), directory_internal.moderate_review_limited(uuid,uuid,text,text)
FROM PUBLIC, anon, authenticated, directory_app_runtime, directory_app_writer;
GRANT EXECUTE ON FUNCTION directory_internal.moderate_business_limited(uuid,uuid,text,text), directory_internal.moderate_review_limited(uuid,uuid,text,text) TO directory_app_moderator;
COMMIT;
