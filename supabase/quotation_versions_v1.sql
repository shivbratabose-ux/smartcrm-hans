-- Quotation history (Dec 2026): every saved state of every quote.
-- Additive and idempotent: safe to run more than once. Nothing existing is
-- altered or dropped.
--
-- 1. quotation_versions — append-only. One row each time a quote is created
--    or its quoted content changes (line items, quantities, prices,
--    discounts, totals, terms, status, approval, validity …). `snapshot` is
--    the whole quotation row except logs, tokens and housekeeping (see
--    `noise` below; keep it in step with NOISE_COLUMNS in
--    src/lib/quotation/quoteHistory.js). The app compares any two snapshots.
--
-- 2. A trigger on quotations writes the rows, so every save is recorded
--    whichever screen made it, including the customer's accept link (an
--    edge function). Nobody can insert, update or delete history through the
--    API. Who: the signed-in CRM user (get_crm_user_id()); for a change made
--    outside a user session (accept link, SQL editor) the `by` of the
--    change-log entry written with it ("customer"), else NULL.
--
-- 3. Read access follows the quote: a user sees a quote's history exactly
--    when they can see the quote (the policy asks quotations, so the
--    quotations read policy applies).
--
-- 4. Every quote that exists today gets one "baseline" row: the quote as it
--    stands when this runs, so its first edit afterwards has a "before".
--
-- The trigger swallows its own errors: a fault in history can never block a
-- quote save.
--
-- Rollback: supabase/quotation_versions_v1_down.sql

BEGIN;

-- ── 1. Table ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.quotation_versions (
  id          BIGSERIAL PRIMARY KEY,
  quote_id    TEXT NOT NULL,         -- quotations.id
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  changed_by  TEXT,                  -- CRM user id; 'customer' = accept link; NULL = outside the app
  kind        TEXT NOT NULL,         -- created | changed | baseline
  note        TEXT,                  -- the change-log entry written with this save, if any
  snapshot    JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quotation_versions_quote ON public.quotation_versions (quote_id, changed_at);

ALTER TABLE public.quotation_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "quotation_versions_read" ON public.quotation_versions;
CREATE POLICY "quotation_versions_read" ON public.quotation_versions
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.quotations q WHERE q.id = quotation_versions.quote_id));
-- No INSERT / UPDATE / DELETE policy: only the trigger below writes.
-- Supabase grants ALL on new tables by default: take everything back, then
-- give signed-in users read only.
REVOKE ALL ON public.quotation_versions FROM anon, authenticated;
GRANT SELECT ON public.quotation_versions TO authenticated;
REVOKE ALL ON SEQUENCE public.quotation_versions_id_seq FROM anon, authenticated;

-- ── 2. Snapshot + trigger ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.quotation_snapshot(r JSONB)
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT r - ARRAY[
    'updated_at', 'created_at', 'change_log', 'email_log', 'last_reminder_at', 'accept_token',
    'attachments', 'handover', 'agreement', 'is_deleted', 'deleted_at', 'deleted_by',
    'delete_reason', 'delete_reason_category'
  ]::text[];
$$;

CREATE OR REPLACE FUNCTION public.log_quotation_version()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  snap_new JSONB := public.quotation_snapshot(to_jsonb(NEW));
  snap_old JSONB;
  v_who    TEXT;
  v_note   TEXT;
  log_new  JSONB := CASE WHEN jsonb_typeof(to_jsonb(NEW) -> 'change_log') = 'array' THEN to_jsonb(NEW) -> 'change_log' ELSE '[]'::jsonb END;
  log_old  JSONB := '[]'::jsonb;
  entry    JSONB;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    snap_old := public.quotation_snapshot(to_jsonb(OLD));
    IF snap_old IS NOT DISTINCT FROM snap_new THEN RETURN NEW; END IF;  -- logs / tokens only
    IF jsonb_typeof(to_jsonb(OLD) -> 'change_log') = 'array' THEN log_old := to_jsonb(OLD) -> 'change_log'; END IF;
  END IF;

  BEGIN v_who := public.get_crm_user_id(); EXCEPTION WHEN OTHERS THEN v_who := NULL; END;
  -- The change-log entry written with this save says why (and, for the
  -- accept link, who).
  IF jsonb_array_length(log_new) > jsonb_array_length(log_old) THEN
    entry := log_new -> (jsonb_array_length(log_new) - 1);
    v_note := NULLIF(COALESCE(NULLIF(entry ->> 'note', ''),
              concat_ws(': ', NULLIF(entry ->> 'field', ''), NULLIF(concat_ws(' → ', NULLIF(entry ->> 'from', ''), NULLIF(entry ->> 'to', '')), ''))), '');
    IF v_who IS NULL THEN v_who := NULLIF(entry ->> 'by', ''); END IF;
  END IF;

  -- A quote saved before history was kept (and missed by the backfill below)
  -- gets its earlier state first, so this save has a "before".
  IF TG_OP = 'UPDATE' AND NOT EXISTS (SELECT 1 FROM public.quotation_versions v WHERE v.quote_id = OLD.id) THEN
    INSERT INTO public.quotation_versions (quote_id, changed_at, changed_by, kind, note, snapshot)
    VALUES (OLD.id, now() - interval '1 millisecond', NULL, 'baseline', NULL, snap_old);
  END IF;

  INSERT INTO public.quotation_versions (quote_id, changed_by, kind, note, snapshot)
  VALUES (NEW.id, v_who, CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'changed' END, v_note, snap_new);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'quotation history not written: %', SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_quotations_history ON public.quotations;
CREATE TRIGGER trg_quotations_history
  AFTER INSERT OR UPDATE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.log_quotation_version();

-- ── 4. Baseline for the quotes that exist today ──────────────────────
INSERT INTO public.quotation_versions (quote_id, changed_by, kind, note, snapshot)
SELECT q.id, NULL, 'baseline', NULL, public.quotation_snapshot(to_jsonb(q))
FROM public.quotations q
WHERE NOT EXISTS (SELECT 1 FROM public.quotation_versions v WHERE v.quote_id = q.id);

COMMIT;
