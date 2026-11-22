-- 0003_pending_insert_policies.sql
-- API validation alone cannot protect direct authenticated PostgREST calls.
-- Preserve ownership and require moderation defaults at the database boundary.
-- No existing rows are changed, and RLS remains enabled on every table.
BEGIN;

DROP POLICY IF EXISTS businesses_insert_own ON public.businesses;
CREATE POLICY businesses_insert_own ON public.businesses
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = owner_id
    AND status = 'pending'
    AND rejection_reason IS NULL
  );

DROP POLICY IF EXISTS reviews_insert_own ON public.reviews;
CREATE POLICY reviews_insert_own ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND status = 'pending'
    AND EXISTS (
      SELECT 1 FROM public.businesses AS business
      WHERE business.id = business_id AND business.status = 'approved'
    )
  );

COMMIT;
