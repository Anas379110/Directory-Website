-- LOCAL PROTOTYPE ONLY. Not a numbered migration or live deployment script.
-- Apply only to a disposable database after migrations 0001-0007.
BEGIN;
CREATE ROLE directory_app_writer NOLOGIN NOINHERIT NOBYPASSRLS;
-- NOLOGIN stand-in: real runtime login provisioning requires separate owner approval.
CREATE ROLE directory_app_runtime NOLOGIN NOINHERIT NOBYPASSRLS;
GRANT directory_app_writer TO directory_app_runtime;
GRANT USAGE ON SCHEMA public, auth TO directory_app_writer;
GRANT SELECT, INSERT ON public.businesses, public.reviews TO directory_app_writer;

REVOKE INSERT ON public.businesses, public.reviews FROM PUBLIC, anon, authenticated;
DROP POLICY businesses_insert_own ON public.businesses;
DROP POLICY reviews_insert_own ON public.reviews;

CREATE POLICY businesses_insert_server ON public.businesses
  FOR INSERT TO directory_app_writer
  WITH CHECK (
    (SELECT auth.uid()) = owner_id
    AND status = 'pending'
    AND rejection_reason IS NULL
  );
CREATE POLICY reviews_insert_server ON public.reviews
  FOR INSERT TO directory_app_writer
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND status = 'pending'
    AND EXISTS (
      SELECT 1 FROM public.businesses AS business
      WHERE business.id = business_id AND business.status = 'approved'
    )
  );
COMMIT;
