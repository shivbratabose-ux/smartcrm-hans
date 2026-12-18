import { useState, useEffect } from "react";
import { Sparkles, KeyRound, CheckCircle2, AlertTriangle, Loader2, RefreshCw, Plus, Trash2, X } from "lucide-react";
import { INIT_USERS } from "../data/constants";
import { DEFAULT_AI_CONFIG, AI_MODELS, GEMINI_MODELS, AI_PROVIDERS, providerLabel, AI_FEATURES, getAiStatus, aiListAccounts, aiSaveAccount, aiDeleteAccount, aiTestAccount } from "../utils/ai";

// ═══════════════════════════════════════════════════════════════════
// AI SETTINGS — admin panel for the optional Claude-powered assistant
// ═══════════════════════════════════════════════════════════════════
// OFF by default. API keys come from AI accounts added here (stored in
// public.ai_accounts, which only the ai-claude edge function can read) or the
// server-side ANTHROPIC_API_KEY secret. A key typed here goes once to the
// edge function and is never shown again — only its last 4 characters.
// Which account each feature uses is non-secret config (accountId,
// featureAccounts) saved with the other flags.
//
// Gated to admin / md / director (the same approval tier used elsewhere).

const ADMIN_ROLES = ["admin", "md", "director"];

function roleOf(userId, orgUsers) {
  const u = (orgUsers || []).find(x => x.id === userId) || INIT_USERS.find(x => x.id === userId);
  return u?.role || "viewer";
}

function Switch({ on, onChange, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      style={{
        width: 42, height: 24, borderRadius: 999, border: "none", cursor: disabled ? "not-allowed" : "pointer",
        background: on ? "var(--brand,#1B6B5A)" : "var(--border,#cbd2d9)", position: "relative",
        transition: "background .15s", opacity: disabled ? 0.5 : 1, flexShrink: 0,
      }}>
      <span style={{
        position: "absolute", top: 3, left: on ? 21 : 3, width: 18, height: 18, borderRadius: "50%",
        background: "#fff", transition: "left .15s", boxShadow: "0 1px 2px rgba(0,0,0,.3)",
      }} />
    </button>
  );
}

export default function AiSettings({ aiConfig, onSave, currentUser, orgUsers }) {
  const role = roleOf(currentUser, orgUsers);
  const isAdmin = ADMIN_ROLES.includes(role);

  const mergeCfg = (c) => ({
    ...DEFAULT_AI_CONFIG, ...(c || {}),
    features: { ...DEFAULT_AI_CONFIG.features, ...(c?.features || {}) },
  });

  const [cfg, setCfg] = useState(mergeCfg(aiConfig));
  const [status, setStatus] = useState(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setCfg(mergeCfg(aiConfig)); /* eslint-disable-next-line */ }, [aiConfig]);

  const checkStatus = async () => {
    setChecking(true);
    const res = await getAiStatus();
    setStatus(res);
    setChecking(false);
  };

  useEffect(() => { if (isAdmin) { checkStatus(); loadAccounts(); } /* eslint-disable-next-line */ }, []);

  // ── AI accounts ──
  const [accounts, setAccounts] = useState(null);     // null = not loaded
  const [accErr, setAccErr] = useState("");
  const [secretSet, setSecretSet] = useState(undefined);
  const [form, setForm] = useState(null);             // null | { id?, label, apiKey }
  const [accBusy, setAccBusy] = useState("");          // "" | "save" | account id
  const [accMsg, setAccMsg] = useState({});           // { [id]: { ok, text } }
  const [confirmDel, setConfirmDel] = useState("");

  const loadAccounts = async () => {
    const res = await aiListAccounts();
    if (res?.ok) { setAccounts(res.result?.accounts || []); setSecretSet(res.result?.secretConfigured); setAccErr(""); }
    else { setAccounts([]); setAccErr(res?.error || "Couldn't load AI accounts."); }
  };
  const saveAccount = async () => {
    if (!form) return;
    setAccBusy("save"); setAccErr("");
    const res = await aiSaveAccount({ id: form.id, label: form.label, provider: form.provider || "anthropic", apiKey: form.apiKey });
    setAccBusy("");
    if (!res?.ok) { setAccErr(res?.error || "Couldn't save the account."); return; }
    const acc = res.result?.account;
    setForm(null);
    await loadAccounts();
    // The first account becomes the default when nothing else is set up.
    if (acc && !form.id && !cfg.accountId && secretSet === false) await persist({ ...cfg, accountId: acc.id });
    if (acc) setAccMsg(m => ({ ...m, [acc.id]: { ok: true, text: form.apiKey ? "Key checked and saved." : "Saved." } }));
    checkStatus();
  };
  const testAccount = async (id) => {
    setAccBusy(id || "secret");
    const res = await aiTestAccount(id);
    setAccBusy("");
    setAccMsg(m => ({ ...m, [id || "secret"]: res?.ok ? { ok: true, text: "Works." } : { ok: false, text: res?.error || "Didn't work." } }));
  };
  const deleteAccount = async (id) => {
    setConfirmDel(""); setAccBusy(id);
    const res = await aiDeleteAccount(id);
    setAccBusy("");
    if (!res?.ok) { setAccErr(res?.error || "Couldn't delete the account."); return; }
    // Features pointing at it go back to the default.
    const fa = Object.fromEntries(Object.entries(cfg.featureAccounts || {}).filter(([, v]) => v !== id));
    if (cfg.accountId === id || Object.keys(fa).length !== Object.keys(cfg.featureAccounts || {}).length) {
      await persist({ ...cfg, accountId: cfg.accountId === id ? "" : cfg.accountId, featureAccounts: fa });
    }
    await loadAccounts(); checkStatus();
  };
  const setDefaultAccount = (id) => persist({ ...cfg, accountId: id });
  const setFeatureAccount = (key, id) => {
    const fa = { ...(cfg.featureAccounts || {}) };
    if (id) fa[key] = id; else delete fa[key];
    persist({ ...cfg, featureAccounts: fa });
  };

  const persist = async (next) => {
    setCfg(next);
    setSaving(true);
    try { await onSave(next); } finally { setSaving(false); }
  };

  const setEnabled = (v) => persist({ ...cfg, enabled: v });
  const setModel = (m) => persist({ ...cfg, model: m });
  const setGeminiModel = (m) => persist({ ...cfg, geminiModel: m });
  const hasGemini = (accounts || []).some(a => a.provider === "gemini");
  const hasClaude = secretSet === true || (accounts || []).some(a => (a.provider || "anthropic") === "anthropic");
  const setFeature = (key, v) => persist({ ...cfg, features: { ...cfg.features, [key]: v } });

  if (!isAdmin) {
    return (
      <div>
        <div className="pg-head">
          <div><div className="pg-title">AI Assistant</div><div className="pg-sub">AI decision support (Claude or Google Gemini)</div></div>
        </div>
        <div className="card" style={{ padding: 24, maxWidth: 640, display: "flex", gap: 10 }}>
          <AlertTriangle size={18} style={{ color: "var(--warn,#b7791f)", flexShrink: 0 }} />
          <p style={{ margin: 0 }}>AI settings can only be changed by an Admin, MD, or Director. Ask one of them to enable the AI features you need.</p>
        </div>
      </div>
    );
  }

  const keyConfigured = status?.ok ? status.keyConfigured : undefined;
  const statusErr = status && status.ok === false ? status.error : null;

  return (
    <div>
      <div className="pg-head">
        <div>
          <div className="pg-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={18} style={{ color: "var(--brand)" }} /> AI Assistant
          </div>
          <div className="pg-sub">Optional AI decision support (Claude or Google Gemini): suggestions only, never automatic actions.{saving ? " · Saving…" : ""}</div>
        </div>
        <div className="pg-actions">
          <button className="btn" onClick={checkStatus} disabled={checking}>
            {checking ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check status
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gap: 16, maxWidth: 760 }}>

        {/* ── AI accounts (API keys) ───────────────────────────── */}
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600 }}>
            <KeyRound size={16} /> AI accounts (API keys)
            {form === null && (
              <button className="btn btn-sm btn-primary" style={{ marginLeft: "auto" }} onClick={() => { setForm({ label: "", provider: "anthropic", apiKey: "" }); setAccErr(""); }}>
                <Plus size={13} /> Add account
              </button>
            )}
          </div>
          <p style={{ margin: "8px 0 10px", color: "var(--muted,#667)", fontSize: 13 }}>
            Add the company&apos;s AI keys, or several (for example a company Claude key and a Gemini key for a pilot team), and choose
            which one each feature uses. Keys are kept on the server: only an Admin, MD or Director can add, replace or delete them, and
            after saving only the last 4 characters are shown. Claude (Anthropic) and Google Gemini keys are supported.
          </p>

          {form && (
            <div style={{ border: "1px solid var(--border,#e2e8f0)", borderRadius: 10, padding: 12, marginBottom: 12, background: "var(--s1,#F8FAFC)" }}>
              <div style={{ display: "flex", alignItems: "center", marginBottom: 8, fontWeight: 600, fontSize: 13 }}>
                {form.id ? "Change account" : "New account"}
                <button className="icon-btn" style={{ marginLeft: "auto" }} title="Cancel" onClick={() => setForm(null)}><X size={14} /></button>
              </div>
              <div className="form-row">
                <div className="form-group"><label>Name</label>
                  <input className="inp" value={form.label} maxLength={60} placeholder={form.provider === "gemini" ? "e.g. Company Gemini" : "e.g. Company Claude"} aria-label="Account name"
                    onChange={e => setForm(f => ({ ...f, label: e.target.value }))} />
                </div>
                <div className="form-group"><label>Provider</label>
                  <select className="inp" value={form.provider || "anthropic"} disabled={!!form.id} aria-label="Provider"
                    title={form.id ? "To switch provider, add a new account" : undefined}
                    onChange={e => setForm(f => ({ ...f, provider: e.target.value }))}>
                    {AI_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-group"><label>{form.id ? "New API key (leave empty to keep the current one)" : "API key"}</label>
                <input className="inp" type="password" autoComplete="off" spellCheck={false} value={form.apiKey} aria-label="API key"
                  placeholder={form.provider === "gemini" ? "Gemini API key" : "sk-ant-..."} onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))} />
                {form.provider === "gemini" ? (
                  <div style={{ fontSize: 12, color: "var(--muted,#667)", marginTop: 4 }}>
                    Create a key in Google AI Studio (aistudio.google.com → API keys) in a Google Cloud project <strong>with billing turned on</strong>.
                    Google may use prompts sent with free-tier keys to improve its products, and people may read them, so free-tier keys are
                    refused: the key is checked with a call to a paid-tier Gemini model before it is saved.
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: "var(--muted,#667)", marginTop: 4 }}>
                    Create a key in the Claude Console (platform.claude.com → API keys). It is checked with Anthropic before it is saved.
                  </div>
                )}
              </div>
              <button className="btn btn-primary" disabled={accBusy === "save" || !form.label.trim() || (!form.id && !form.apiKey.trim())} onClick={saveAccount}>
                {accBusy === "save" ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />} {form.apiKey.trim() ? "Check key and save" : "Save"}
              </button>
            </div>
          )}

          {accErr && (
            <div style={{ color: "var(--danger,#c0392b)", display: "flex", gap: 6, alignItems: "center", fontSize: 13, marginBottom: 10 }}>
              <AlertTriangle size={14} /> {accErr}
            </div>
          )}

          {accounts === null ? (
            <div style={{ color: "var(--muted,#667)", fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}><Loader2 size={14} className="spin" /> Loading accounts…</div>
          ) : (
            <table className="tbl" style={{ fontSize: 13 }}>
              <thead><tr><th>Default</th><th>Account</th><th>Key</th><th></th></tr></thead>
              <tbody>
                {accounts.map(a => (
                  <tr key={a.id}>
                    <td><input type="radio" name="ai-default-account" aria-label={`Use ${a.label} by default`} checked={cfg.accountId === a.id} disabled={saving} onChange={() => setDefaultAccount(a.id)} /></td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{a.label}</div>
                      <div style={{ fontSize: 12, color: "var(--muted,#667)" }}>{providerLabel(a.provider)}{a.createdBy ? ` · added by ${a.createdBy}` : ""}</div>
                      {accMsg[a.id] && <div style={{ fontSize: 12, color: accMsg[a.id].ok ? "var(--brand,#1B6B5A)" : "var(--danger,#c0392b)" }}>{accMsg[a.id].text}</div>}
                    </td>
                    <td style={{ fontFamily: "monospace" }}>{a.keyHint}</td>
                    <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                      <button className="btn btn-sm" disabled={!!accBusy} onClick={() => testAccount(a.id)}>{accBusy === a.id ? <Loader2 size={13} className="spin" /> : null}Test</button>{" "}
                      <button className="btn btn-sm" disabled={!!accBusy} onClick={() => { setForm({ id: a.id, label: a.label, provider: a.provider || "anthropic", apiKey: "" }); setAccErr(""); }}>Change</button>{" "}
                      {confirmDel === a.id
                        ? <button className="btn btn-sm" style={{ color: "var(--danger,#c0392b)" }} onClick={() => deleteAccount(a.id)}>Confirm delete</button>
                        : <button className="icon-btn" title={`Delete ${a.label}`} aria-label={`Delete ${a.label}`} disabled={!!accBusy} onClick={() => setConfirmDel(a.id)}><Trash2 size={14} /></button>}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td><input type="radio" name="ai-default-account" aria-label="Use the server secret by default" checked={!cfg.accountId} disabled={saving} onChange={() => setDefaultAccount("")} /></td>
                  <td>
                    <div style={{ fontWeight: 600 }}>Server secret</div>
                    <div style={{ fontSize: 12, color: "var(--muted,#667)" }}>Claude key (ANTHROPIC_API_KEY) on Supabase, set from a terminal</div>
                    {accMsg.secret && <div style={{ fontSize: 12, color: accMsg.secret.ok ? "var(--brand,#1B6B5A)" : "var(--danger,#c0392b)" }}>{accMsg.secret.text}</div>}
                  </td>
                  <td style={{ fontSize: 12, color: "var(--muted,#667)" }}>{secretSet === true ? "set" : secretSet === false ? "not set" : "—"}</td>
                  <td style={{ textAlign: "right" }}>
                    {secretSet && <button className="btn btn-sm" disabled={!!accBusy} onClick={() => testAccount("")}>{accBusy === "secret" ? <Loader2 size={13} className="spin" /> : null}Test</button>}
                  </td>
                </tr>
              </tbody>
            </table>
          )}

          <div style={{ marginTop: 10, fontSize: 13 }}>
            {checking ? (
              <span style={{ color: "var(--muted,#667)", display: "inline-flex", gap: 6, alignItems: "center" }}>
                <Loader2 size={14} className="spin" /> Checking server…
              </span>
            ) : statusErr ? (
              <span style={{ color: "var(--danger,#c0392b)", display: "inline-flex", gap: 6, alignItems: "center" }}>
                <AlertTriangle size={14} /> Couldn’t reach the AI service: {statusErr}
              </span>
            ) : keyConfigured === true ? (
              <span style={{ color: "var(--brand,#1B6B5A)", display: "inline-flex", gap: 6, alignItems: "center" }}>
                <CheckCircle2 size={14} /> {status?.keySource === "account" ? `AI calls use the account “${status.accountLabel}” (${providerLabel(status.provider)}) unless a feature below picks another.` : "AI calls use the server secret unless a feature below picks an account."}
              </span>
            ) : keyConfigured === false ? (
              <span style={{ color: "var(--warn,#b7791f)", display: "inline-flex", gap: 6, alignItems: "center" }}>
                <AlertTriangle size={14} /> No API key yet. Add an account above; AI calls fail until there is one.
              </span>
            ) : (
              <span style={{ color: "var(--muted,#667)" }}>Click “Check status” to verify the key.</span>
            )}
          </div>
          <details style={{ marginTop: 8, fontSize: 12.5, color: "var(--muted,#667)" }}>
            <summary style={{ cursor: "pointer" }}>Keep the key out of the database instead</summary>
            <p style={{ margin: "6px 0" }}>
              The most locked-down option is a Supabase server secret: no account rows, and the key never passes through the CRM.
              Choose “Server secret” as the default above and set it from a terminal:
            </p>
            <pre style={{ background: "#0d1117", color: "#e6edf3", padding: "10px 12px", borderRadius: 8, fontSize: 12, overflowX: "auto", margin: 0 }}>{`supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
supabase functions deploy ai-claude`}</pre>
          </details>
        </div>

        {/* ── Master switch ─────────────────────────────────────── */}
        <div className="card" style={{ padding: 18, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
          <div>
            <div style={{ fontWeight: 600 }}>Enable AI features</div>
            <div style={{ fontSize: 13, color: "var(--muted,#667)", marginTop: 2 }}>
              Off by default. When off, no AI buttons appear anywhere and nothing is ever sent to an AI provider.
            </div>
          </div>
          <Switch on={!!cfg.enabled} onChange={setEnabled} disabled={saving} />
        </div>

        {/* ── Model + features (only meaningful when enabled) ───── */}
        <div className="card" style={{ padding: 18, opacity: cfg.enabled ? 1 : 0.55 }}>
          {(hasClaude || !hasGemini) && (<>
            <div style={{ fontWeight: 600, marginBottom: 10 }}>{hasGemini ? "Claude model" : "Model"}</div>
            <select className="inp" aria-label="Claude model" value={cfg.model} onChange={e => setModel(e.target.value)} disabled={!cfg.enabled || saving} style={{ maxWidth: 420 }}>
              {AI_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <div style={{ fontSize: 12, color: "var(--muted,#667)", marginTop: 6 }}>
              Opus is the most capable; Haiku is the cheapest for high-volume use. Cost scales with usage.
            </div>
          </>)}
          {hasGemini && (<>
            <div style={{ fontWeight: 600, margin: hasClaude ? "16px 0 10px" : "0 0 10px" }}>Gemini model</div>
            <select className="inp" aria-label="Gemini model" value={cfg.geminiModel || "gemini-4-neon"} onChange={e => setGeminiModel(e.target.value)} disabled={!cfg.enabled || saving} style={{ maxWidth: 420 }}>
              {GEMINI_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <div style={{ fontSize: 12, color: "var(--muted,#667)", marginTop: 6 }}>
              Used by every feature that runs on a Gemini account. Neon and Carbon need a paid Gemini API key. The chat assistants
              (Quote and Targets) use Claude Opus 5.5 on Claude accounts and this model on Gemini accounts.
            </div>
          </>)}

          <div style={{ fontWeight: 600, margin: "18px 0 10px" }}>Features</div>
          <div style={{ display: "grid", gap: 10 }}>
            {AI_FEATURES.map(f => (
              <div key={f.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, padding: "8px 0", borderTop: "1px solid var(--border,#eee)" }}>
                <div>
                  <div style={{ fontWeight: 500 }}>{f.label}</div>
                  <div style={{ fontSize: 12.5, color: "var(--muted,#667)", marginTop: 2 }}>{f.desc}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                  {accounts?.length > 0 && (
                    <select className="inp" style={{ width: 170, fontSize: 12.5 }} aria-label={`Account for ${f.label}`}
                      value={cfg.featureAccounts?.[f.key] || ""} disabled={!cfg.enabled || saving}
                      onChange={e => setFeatureAccount(f.key, e.target.value)}>
                      <option value="">Default account</option>
                      {accounts.map(a => <option key={a.id} value={a.id}>{a.label}{a.provider === "gemini" ? " (Gemini)" : ""}</option>)}
                    </select>
                  )}
                  <Switch on={cfg.features?.[f.key] !== false} onChange={v => setFeature(f.key, v)} disabled={!cfg.enabled || saving} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Privacy / governance note ─────────────────────────── */}
        <div className="card" style={{ padding: 18, fontSize: 12.5, color: "var(--muted,#667)" }}>
          <strong style={{ color: "var(--ink,#1a2230)" }}>How your data is used:</strong> when a feature runs, only the
          specific record’s fields (or the document you upload) are sent to the AI provider of the account that feature
          uses (Anthropic’s Claude API, or Google’s Gemini API with store off) to generate a suggestion. The AI never edits records, sends messages, or makes decisions on its own — a person always
          reviews and chooses what to keep.
        </div>
      </div>
    </div>
  );
}
