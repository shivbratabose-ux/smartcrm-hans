-- ═══════════════════════════════════════════════════════════════════
-- AI ACCOUNTS — API keys an admin adds in AI Settings
-- ═══════════════════════════════════════════════════════════════════
-- Lets an admin add several AI accounts from the CRM (for example the
-- company's Claude key and a second Claude key for a pilot team) and
-- choose which one each AI feature uses, instead of only the single
-- ANTHROPIC_API_KEY server secret.
--
-- ── SECURITY ───────────────────────────────────────────────────────
-- * Keys are stored in this table, NOT in app_settings.ai_config (which
--   every signed-in user's browser loads).
-- * RLS is on and there are NO policies for anon or authenticated, and
--   their table privileges are revoked: the browser can neither read nor
--   write this table, even with a crafted request. Only the service role
--   (the ai-claude edge function) can. The function checks the caller is
--   an admin / md / director before adding, changing or deleting a key,
--   and only ever returns the label, provider and last 4 characters.
-- * The table is NOT added to the supabase_realtime publication.
-- * Storing keys in the database is a step down from keeping them only
--   as Supabase secrets: anyone with the service-role key or database
--   access (backups included) can read them. The ANTHROPIC_API_KEY secret
--   still works and is used whenever no account is chosen.
--
-- Which account a feature uses is non-secret and lives in ai_config:
--   "accountId": "<uuid>"                       default for every feature
--   "featureAccounts": { "quoteAssistant": "<uuid>" }   per-feature override
--
-- Safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.ai_accounts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label       TEXT NOT NULL,
  provider    TEXT NOT NULL DEFAULT 'anthropic',
  api_key     TEXT NOT NULL,
  key_last4   TEXT,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_accounts ENABLE ROW LEVEL SECURITY;
-- Deliberately no CREATE POLICY: with RLS on and no policy, anon and
-- authenticated see zero rows and cannot insert/update/delete.
REVOKE ALL ON public.ai_accounts FROM anon, authenticated;
GRANT ALL ON public.ai_accounts TO service_role;

-- Check (should return 0 rows for anon/authenticated):
--   SELECT grantee, privilege_type FROM information_schema.role_table_grants
--   WHERE table_name = 'ai_accounts' AND grantee IN ('anon','authenticated');

-- Rollback:
--   DROP TABLE IF EXISTS public.ai_accounts;
--   (then clear "accountId" / "featureAccounts" in AI Settings, or they are
--    ignored: the server falls back to the ANTHROPIC_API_KEY secret.)
