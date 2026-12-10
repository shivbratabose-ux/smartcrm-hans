-- Discount approval gate (9 Dec 2026). Idempotent: safe to run more than once.
--
-- The CRM already blocks these in the browser (lib/quotation/approvalGate.js).
-- This file makes the database refuse them too, so a stale tab or a hand-made
-- request cannot get round the rule "no account number until the discount is
-- approved":
--
-- 1. Only an approver can write a quote's approval as Approved or Rejected, or
--    change approved_by. Approvers are Admin, MD, Director, VP Sales &
--    Marketing, and the people picked in Masters → Quotation Rules (the
--    general approver list and every approval level). A quote's owner can
--    still set Pending or Not Required: every save in the pricing builder does.
-- 2. Only Admin, MD, Director or Finance can make an account Active, or change
--    the account number of an Active account.
-- 3. is_quote_desk_member() also counts the people picked on an approval
--    level, so they can see and update the quotes they approve.
--
-- Rows written by the service role (edge functions) or from the SQL editor
-- (no signed-in CRM user) are not checked.
-- A refused write raises an error, so the triggers fire only when a guarded
-- column actually changes; every other update passes untouched.
--
-- Also deploy the quote-accept edge function after this change: it now
-- refuses to accept a quote whose approval is Pending or Rejected.
--   supabase functions deploy quote-accept
--
-- To remove (rollback):
--   DROP TRIGGER IF EXISTS trg_quote_approval_guard ON public.quotations;
--   DROP TRIGGER IF EXISTS trg_account_activation_guard ON public.accounts;
--   DROP FUNCTION IF EXISTS public.quote_approval_guard();
--   DROP FUNCTION IF EXISTS public.account_activation_guard();
--   DROP FUNCTION IF EXISTS public.is_quote_approver();
--   then re-run quote_to_accounts_v1.sql for the earlier is_quote_desk_member(),
--   and only after that:
--   DROP FUNCTION IF EXISTS public.quote_config_user_ids(BOOLEAN);

BEGIN;

-- People picked in Masters → Quotation Rules: general approvers, every
-- approval level's people, and (for the desk) the Accounts team.
CREATE OR REPLACE FUNCTION public.quote_config_user_ids(p_include_accounts BOOLEAN)
RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(s.masters #> '{quotation,quoteConfig,approverIds}') = 'array'
                THEN s.masters #> '{quotation,quoteConfig,approverIds}' ELSE '[]'::jsonb END
           || CASE WHEN p_include_accounts AND jsonb_typeof(s.masters #> '{quotation,quoteConfig,accountsUserIds}') = 'array'
                THEN s.masters #> '{quotation,quoteConfig,accountsUserIds}' ELSE '[]'::jsonb END)
  FROM public.app_settings s
  WHERE s.scope = 'org'
  UNION
  SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(lvl -> 'userIds') = 'array' THEN lvl -> 'userIds' ELSE '[]'::jsonb END)
  FROM public.app_settings s,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.masters #> '{quotation,quoteConfig,approvalLevels}') = 'array'
                                         THEN s.masters #> '{quotation,quoteConfig,approvalLevels}' ELSE '[]'::jsonb END) lvl
  WHERE s.scope = 'org';
$$;
REVOKE ALL ON FUNCTION public.quote_config_user_ids(BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_config_user_ids(BOOLEAN) TO authenticated, service_role;

-- 3. The quote desk now includes approval-level people.
CREATE OR REPLACE FUNCTION public.is_quote_desk_member()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.get_crm_user_id() IN (SELECT public.quote_config_user_ids(true)), false);
$$;
REVOKE ALL ON FUNCTION public.is_quote_desk_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_quote_desk_member() TO authenticated, service_role;

-- May the signed-in user decide a quote's discount?
CREATE OR REPLACE FUNCTION public.is_quote_approver()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.get_crm_role() IN ('admin', 'md', 'director', 'vp_sales_mkt'), false)
      OR COALESCE(public.get_crm_user_id() IN (SELECT public.quote_config_user_ids(false)), false);
$$;
REVOKE ALL ON FUNCTION public.is_quote_approver() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_quote_approver() TO authenticated, service_role;

-- 1. Quotes: only an approver records a decision.
CREATE OR REPLACE FUNCTION public.quote_approval_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.get_crm_user_id() IS NULL THEN RETURN NEW; END IF;   -- service role / SQL editor
  IF (NEW.approval_status IS DISTINCT FROM OLD.approval_status AND NEW.approval_status IN ('Approved', 'Rejected'))
     OR (NULLIF(btrim(NEW.approved_by), '') IS DISTINCT FROM NULLIF(btrim(OLD.approved_by), '') AND COALESCE(btrim(NEW.approved_by), '') <> '') THEN
    IF NOT public.is_quote_approver() THEN
      RAISE EXCEPTION 'Only a quote approver can approve or reject a discount (quote %).', COALESCE(NEW.quote_no, NEW.id)
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_quote_approval_guard ON public.quotations;
CREATE TRIGGER trg_quote_approval_guard
  BEFORE UPDATE OF approval_status, approved_by ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.quote_approval_guard();

-- 2. Accounts: only Finance, Admin, MD or Director activate an account or
--    change an active account's number.
CREATE OR REPLACE FUNCTION public.account_activation_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.get_crm_user_id() IS NULL THEN RETURN NEW; END IF;   -- service role / SQL editor
  IF COALESCE(public.get_crm_role() IN ('admin', 'md', 'director', 'finance'), false) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    -- The CRM saves with upsert, which fires this INSERT trigger even for a
    -- row that exists; the UPDATE trigger then checks that row's change.
    IF EXISTS (SELECT 1 FROM public.accounts WHERE id = NEW.id) THEN RETURN NEW; END IF;
    IF NEW.status = 'Active' THEN
      RAISE EXCEPTION 'Only Finance, Admin, MD or Director can create an Active account (%). Save it as Prospect or Pending Approval.', NEW.name
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.status = 'Active' AND OLD.status IS DISTINCT FROM 'Active')
     OR (OLD.status = 'Active' AND NULLIF(btrim(NEW.account_no), '') IS DISTINCT FROM NULLIF(btrim(OLD.account_no), '')) THEN
    RAISE EXCEPTION 'Only Finance, Admin, MD or Director can activate an account or change its account number (%).', NEW.name
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_account_activation_guard ON public.accounts;
CREATE TRIGGER trg_account_activation_guard
  BEFORE INSERT OR UPDATE OF status, account_no ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.account_activation_guard();

COMMIT;
