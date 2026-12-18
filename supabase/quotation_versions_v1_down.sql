-- Rollback of quotation_versions_v1.sql: stops recording quote history and
-- removes the history kept so far. The quotations table is not touched.
BEGIN;
DROP TRIGGER IF EXISTS trg_quotations_history ON public.quotations;
DROP FUNCTION IF EXISTS public.log_quotation_version();
DROP FUNCTION IF EXISTS public.quotation_snapshot(JSONB);
DROP TABLE IF EXISTS public.quotation_versions;
COMMIT;
