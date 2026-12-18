// Google Gemini adapter for the ai-claude edge function.
// Plain JS with no imports, so the edge function (Deno) and the Node tests
// (scripts/test-ai-gemini.mjs) share exactly this code. The only network
// call is callGemini()/checkGeminiKey(), which take a fetch function.
//
// API: Gemini Interactions API (POST /v1beta/interactions, x-goog-api-key).
// We always send store:false so Google does not keep the CRM data for later
// retrieval, and we send the whole chat as one user_input step (the CRM keeps
// only message text, not Gemini's own thinking steps, which a multi-step
// replay would need).
//
// Data use: Google uses prompts sent with an UNPAID (free-tier) key to
// improve its products, and people may read them. Only keys from a Google
// Cloud project with billing on are "Paid Services", where prompts are not
// used that way. AI Settings says so; the key check uses a paid-only model.

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

// Models an admin may pick for Gemini accounts (AI Settings → Gemini model).
export const GEMINI_MODELS = [
  { id: "gemini-4-neon", label: "Gemini 4 Neon: strong and fast (recommended)" },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon: deepest reasoning, slowest" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen: fast, lower cost" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite: fastest, lowest cost" },
];
export const DEFAULT_GEMINI_MODEL = "gemini-4-neon";
// The key check asks this model for one word. Neon needs the paid tier, so
// a free-tier key is refused here instead of quietly sending CRM data.
export const GEMINI_CHECK_MODEL = "gemini-4-neon";
// Thinking tokens count toward max_output_tokens; leave plenty of room.
export const GEMINI_MAX_OUTPUT = 65536;

/** The Gemini model from ai_config.geminiModel, or the default. */
export function geminiModelFor(aiConfig) {
  const m = aiConfig?.geminiModel;
  return GEMINI_MODELS.some((x) => x.id === m) ? m : DEFAULT_GEMINI_MODEL;
}

/** Claude effort / thinking → Gemini thinking_level (low | medium | high). */
export function thinkingLevelFor({ thinking, effort } = {}) {
  if (!thinking) return "low";
  return effort === "high" || effort === "xhigh" || effort === "max" ? "high" : "medium";
}

/** One transcript text for a multi-turn chat (last turn is the user's). */
export function chatTranscript(turns, latestExtra = "") {
  const list = (turns || []).filter((t) => t && String(t.content || "").trim());
  const last = list[list.length - 1];
  const earlier = list.slice(0, -1);
  const who = (r) => (r === "assistant" ? "Assistant" : "User");
  const parts = [];
  if (earlier.length) {
    parts.push("CONVERSATION SO FAR:");
    for (const t of earlier) parts.push(`${who(t.role)}: ${t.content}`);
    parts.push("");
  }
  parts.push("NEWEST MESSAGE FROM THE USER:");
  parts.push(last ? String(last.content) : "");
  if (latestExtra) parts.push("", latestExtra);
  return parts.join("\n");
}

/**
 * Build the Interactions request body.
 *  system   — string (all system text joined)
 *  text     — the user turn's text
 *  images   — [{ data, mimeType }] base64
 *  pdfs     — [{ data }] base64 PDFs
 *  schema   — JSON schema for the reply
 */
export function buildGeminiRequest({ model, system, text, images = [], pdfs = [], schema, thinkingLevel = "medium", maxOutputTokens = GEMINI_MAX_OUTPUT }) {
  const content = [];
  for (const img of images) content.push({ type: "image", data: img.data, mime_type: img.mimeType });
  for (const pdf of pdfs) content.push({ type: "document", data: pdf.data, mime_type: "application/pdf" });
  content.push({ type: "text", text: String(text || "") });
  const body = {
    model,
    store: false,
    input: [{ type: "user_input", content }],
    generation_config: { thinking_level: thinkingLevel, max_output_tokens: maxOutputTokens },
  };
  if (system) body.system_instruction = String(system);
  if (schema) body.response_format = { type: "text", mime_type: "application/json", schema };
  return body;
}

/**
 * Read an Interactions response.
 * Returns { outcome: "ok" | "cut_off" | "refusal" | "error", text, error, usage, model }.
 */
export function parseGeminiResponse(data) {
  const d = data || {};
  const steps = Array.isArray(d.steps) ? d.steps : [];
  const outputs = steps.filter((s) => s && s.type === "model_output");
  const last = outputs[outputs.length - 1];
  const text = (last?.content || [])
    .filter((c) => c && c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("");
  const u = d.usage || {};
  const usage = {
    input: u.total_input_tokens ?? null,
    output: u.total_output_tokens ?? null,
    cacheRead: u.total_cached_tokens ?? null,
    cacheWrite: null,
  };
  const errText = (Array.isArray(d.errors) ? d.errors : []).map((e) => e?.message).filter(Boolean).join("; ");
  const base = { text, usage, model: d.model || "" };
  if (d.status === "incomplete" || d.status === "requires_continuation") return { ...base, outcome: "cut_off", error: "" };
  if (d.status === "failed" || d.status === "cancelled") {
    const safety = /safety|block|policy|prohibit/i.test(errText);
    return { ...base, outcome: safety ? "refusal" : "error", error: errText || `Gemini returned status "${d.status}".` };
  }
  if (!text.trim()) return { ...base, outcome: "error", error: errText || "Gemini returned no text." };
  return { ...base, outcome: "ok", error: "" };
}

/** Google's error body → one readable line. */
export function googleMessage(body) {
  const e = body?.error || {};
  return String(e.message || (typeof body === "string" ? body : "") || "").slice(0, 300).trim().replace(/[.\s]+$/, "");
}

export function geminiErrorMessage(status, body) {
  const msg = googleMessage(body);
  if (status === 400 && /api key/i.test(msg)) return "Google rejected this key. Check it was copied in full from Google AI Studio.";
  if (status === 401 || status === 403) return `Google refused this key (${status})${msg ? `: ${msg}` : ""}. Use a key from a Google Cloud project with billing on.`;
  if (status === 429) return `Gemini rate limit or quota reached (429)${msg ? `: ${msg}` : ""}.`;
  return `Gemini error (${status})${msg ? `: ${msg}` : ""}`;
}

/** POST an Interactions request. Returns { httpStatus, data } or throws. */
export async function callGemini({ apiKey, body, fetchImpl }) {
  const f = fetchImpl || fetch;
  const res = await f(`${GEMINI_BASE}/interactions`, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { httpStatus: res.status, data };
}

/**
 * Live key check: one tiny request to a paid-tier model.
 * Returns "" when the key works, else a message for AI Settings.
 */
export async function checkGeminiKey(apiKey, fetchImpl) {
  try {
    const { httpStatus, data } = await callGemini({
      apiKey,
      fetchImpl,
      body: {
        model: GEMINI_CHECK_MODEL,
        store: false,
        input: "Reply with the single word OK.",
        generation_config: { thinking_level: "low", max_output_tokens: 256 },
      },
    });
    if (httpStatus >= 200 && httpStatus < 300) return "";
    // A key on the free tier cannot use the paid-only check model.
    const raw = googleMessage(data);
    if (httpStatus === 403 || httpStatus === 404 || /billing|paid|tier|not available|not found/i.test(raw)) {
      return `Google refused this key (${httpStatus})${raw ? `: ${raw}` : ""}. The CRM needs a key from a Google Cloud project with billing on, because Google may use free-tier prompts to improve its products.`;
    }
    return geminiErrorMessage(httpStatus, data);
  } catch (e) {
    return `Could not reach Google to check the key: ${e?.message || e}`;
  }
}
