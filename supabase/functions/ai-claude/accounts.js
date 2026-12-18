// AI accounts: which stored API key a request uses.
// Plain JS with no imports, so the edge function (Deno) and the Node tests
// (scripts/test-ai-accounts.mjs) share exactly this code.
//
// Keys live in public.ai_accounts (supabase/ai_accounts_v1.sql). Only the
// service role can read that table; the browser only ever sees publicAccount()
// (label, provider, last 4 characters). Which account a feature uses is
// non-secret config in app_settings.ai_config:
//   accountId        default account for every feature ("" = server secret)
//   featureAccounts  { [feature]: accountId } per-feature override
// Resolution order: feature override → default account → ANTHROPIC_API_KEY.
// Providers: "anthropic" (Claude) and "gemini" (Google Gemini, see gemini.js).
// The ANTHROPIC_API_KEY secret is always a Claude key.

export const ACCOUNT_PROVIDERS = ["anthropic", "gemini"];
export const PROVIDER_LABELS = { anthropic: "Claude (Anthropic)", gemini: "Google Gemini" };
export const ACCOUNT_ADMIN_ROLES = ["admin", "md", "director"];

/** Account ids to try for a feature, most specific first, no blanks or repeats. */
export function accountIdsFor(aiConfig, feature) {
  const c = aiConfig || {};
  const ids = [c.featureAccounts?.[feature], c.accountId]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);
  return [...new Set(ids)];
}

/**
 * Pick the key for a feature. `rows` are the ai_accounts rows for
 * accountIdsFor(); `envKey` is the ANTHROPIC_API_KEY secret.
 * Returns { apiKey, provider, source: "account" | "secret" | "none", accountId, label }.
 */
export function resolveKey(aiConfig, feature, rows, envKey) {
  const byId = new Map((rows || []).filter((r) => r && r.api_key).map((r) => [r.id, r]));
  for (const id of accountIdsFor(aiConfig, feature)) {
    const r = byId.get(id);
    if (r && ACCOUNT_PROVIDERS.includes(r.provider || "anthropic")) {
      return { apiKey: r.api_key, provider: r.provider || "anthropic", source: "account", accountId: r.id, label: r.label || "" };
    }
  }
  if (envKey) return { apiKey: envKey, provider: "anthropic", source: "secret", accountId: "", label: "" };
  return { apiKey: "", provider: "", source: "none", accountId: "", label: "" };
}

/** "••••abcd": the only form of a key that ever leaves the server. */
export function maskKey(key) {
  const k = String(key || "");
  return k.length >= 8 ? `••••${k.slice(-4)}` : "••••";
}

/** Shape check before a key is saved (the live check is a models call). */
export function checkKey(provider, key) {
  const k = String(key || "").trim();
  if (!ACCOUNT_PROVIDERS.includes(provider)) return `Provider "${provider}" is not supported yet.`;
  if (provider === "gemini") {
    if (!k) return "Paste the API key.";
    if (/\s/.test(k)) return "The key has spaces in it. Copy it again from Google AI Studio.";
    if (/^sk-ant-/.test(k)) return 'That is a Claude key. Choose "Claude (Anthropic)" as the provider.';
    if (k.length < 20) return "That key is too short. Copy it again from Google AI Studio.";
    return ""; // the live check (a call to a paid-tier model) is the real test
  }
  if (/\s/.test(k)) return "The key has spaces in it. Copy it again from the Claude Console.";
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return 'That does not look like an Anthropic API key (it starts with "sk-ant-").';
  return "";
}

/** What listAccounts returns: never the key itself. */
export function publicAccount(row) {
  return {
    id: row.id,
    label: row.label || "",
    provider: row.provider || "anthropic",
    keyHint: row.key_last4 ? `••••${row.key_last4}` : "••••",
    createdBy: row.created_by || "",
    updatedAt: row.updated_at || row.created_at || null,
  };
}

/** Clean a label typed in AI Settings. */
export function cleanLabel(label) {
  return String(label || "").replace(/\s+/g, " ").trim().slice(0, 60);
}
