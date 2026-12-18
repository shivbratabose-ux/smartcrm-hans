// Gemini adapter: request shape, response reading, key check, model list.
// Run: node scripts/test-ai-gemini.mjs
// No network: fetch is faked. Dummy keys only — this repo is public.
import fs from "node:fs";
import {
  buildGeminiRequest, parseGeminiResponse, callGemini, checkGeminiKey, geminiErrorMessage,
  geminiModelFor, thinkingLevelFor, chatTranscript, GEMINI_MODELS, DEFAULT_GEMINI_MODEL, GEMINI_BASE,
} from "../supabase/functions/ai-claude/gemini.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};
const KEY = "test-gemini-dummy-" + "k".repeat(20);
const schema = { type: "object", additionalProperties: false, properties: { reply: { type: "string" } }, required: ["reply"] };

// ── request
const req = buildGeminiRequest({
  model: "gemini-4-neon", system: "SYS", text: "Hello", schema, thinkingLevel: "medium",
  images: [{ data: "IMG64", mimeType: "image/png" }], pdfs: [{ data: "PDF64" }],
});
check("store is off, so Google keeps nothing for retrieval", req.store, false);
check("system text goes in system_instruction", req.system_instruction, "SYS");
check("one user_input step: image, PDF, then text", req.input.map(s => [s.type, s.content.map(c => c.type)]), [["user_input", ["image", "document", "text"]]]);
check("image and PDF keep data + mime type", [req.input[0].content[0], req.input[0].content[1]], [
  { type: "image", data: "IMG64", mime_type: "image/png" }, { type: "document", data: "PDF64", mime_type: "application/pdf" }]);
check("JSON schema output", req.response_format, { type: "text", mime_type: "application/json", schema });
check("thinking level and a large output budget", req.generation_config, { thinking_level: "medium", max_output_tokens: 65536 });
check("no Claude-only fields leak in", ["cache_control", "betas", "fallbacks", "output_config", "temperature"].filter(k => JSON.stringify(req).includes(k)), []);

// ── chat history is flattened into one transcript
const t = chatTranscript([{ role: "user", content: "Q3 targets" }, { role: "assistant", content: "For whom?" }, { role: "user", content: "My team" }]);
check("transcript keeps earlier turns and marks the newest", t, "CONVERSATION SO FAR:\nUser: Q3 targets\nAssistant: For whom?\n\nNEWEST MESSAGE FROM THE USER:\nMy team");
check("single message has no history header", chatTranscript([{ role: "user", content: "Hi" }]), "NEWEST MESSAGE FROM THE USER:\nHi");

// ── thinking / model
check("thinking off → low", thinkingLevelFor({ thinking: false, effort: "low" }), "low");
check("thinking + high effort → high", thinkingLevelFor({ thinking: true, effort: "high" }), "high");
check("thinking + medium effort → medium", thinkingLevelFor({ thinking: true, effort: "medium" }), "medium");
check("model from config", geminiModelFor({ geminiModel: "gemini-4-hydrogen" }), "gemini-4-hydrogen");
check("unknown model falls back to the default", geminiModelFor({ geminiModel: "gemini-9-made-up" }), DEFAULT_GEMINI_MODEL);
const clientSrc = fs.readFileSync(new URL("../src/utils/ai.js", import.meta.url), "utf8");
check("client model list matches the server list", GEMINI_MODELS.every(m => clientSrc.includes(`id: "${m.id}"`)), true);

// ── responses
const ok = parseGeminiResponse({
  model: "gemini-4-neon", status: "completed",
  steps: [{ type: "user_input", content: [] }, { type: "thought", content: [] }, { type: "model_output", content: [{ type: "text", text: '{"reply":' }, { type: "text", text: '"hi"}' }] }],
  usage: { total_input_tokens: 10, total_output_tokens: 5, total_cached_tokens: 2 },
});
check("completed → text joined from the last model_output", [ok.outcome, JSON.parse(ok.text).reply], ["ok", "hi"]);
check("usage mapped to the CRM shape", ok.usage, { input: 10, output: 5, cacheRead: 2, cacheWrite: null });
check("incomplete → cut_off", parseGeminiResponse({ status: "incomplete", steps: [{ type: "model_output", content: [{ type: "text", text: '{"rep' }] }] }).outcome, "cut_off");
check("failed with a safety error → refusal", parseGeminiResponse({ status: "failed", steps: [], errors: [{ message: "Blocked by safety filters" }] }).outcome, "refusal");
check("failed otherwise → error with Google's message", [parseGeminiResponse({ status: "failed", errors: [{ message: "Internal" }] }).outcome, parseGeminiResponse({ status: "failed", errors: [{ message: "Internal" }] }).error], ["error", "Internal"]);
check("completed with no text → error", parseGeminiResponse({ status: "completed", steps: [] }).outcome, "error");

// ── errors
check("bad key message", geminiErrorMessage(400, { error: { message: "API key not valid. Please pass a valid API key." } }), "Google rejected this key. Check it was copied in full from Google AI Studio.");
check("rate limit message", geminiErrorMessage(429, { error: { message: "Quota exceeded" } }), "Gemini rate limit or quota reached (429): Quota exceeded.");

// ── HTTP call (fake fetch)
let seen = null;
const fakeFetch = (status, body) => async (url, init) => { seen = { url, init }; return { status, json: async () => body }; };
const r = await callGemini({ apiKey: KEY, body: { model: "m" }, fetchImpl: fakeFetch(200, { status: "completed" }) });
check("POSTs to the Interactions endpoint with the key header", [seen.url, seen.init.method, seen.init.headers["x-goog-api-key"] === KEY, r.httpStatus], [`${GEMINI_BASE}/interactions`, "POST", true, 200]);
check("the key is never in the URL", seen.url.includes(KEY), false);
check("key check passes on 200", await checkGeminiKey(KEY, fakeFetch(200, { status: "completed" })), "");
check("key check uses a paid-tier model with store off", [JSON.parse(seen.init.body).model, JSON.parse(seen.init.body).store], ["gemini-4-neon", false]);
const freeTier = await checkGeminiKey(KEY, fakeFetch(403, { error: { message: "This model requires a paid tier." } }));
check("free-tier key is refused with one clear message", freeTier, "Google refused this key (403): This model requires a paid tier. The CRM needs a key from a Google Cloud project with billing on, because Google may use free-tier prompts to improve its products.");
check("bad key is refused", await checkGeminiKey(KEY, fakeFetch(400, { error: { message: "API key not valid." } })), "Google rejected this key. Check it was copied in full from Google AI Studio.");
check("network failure is reported", await checkGeminiKey(KEY, async () => { throw new Error("offline"); }), "Could not reach Google to check the key: offline");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
