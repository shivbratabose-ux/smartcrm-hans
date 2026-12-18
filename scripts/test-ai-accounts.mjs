// AI accounts: which key each AI feature uses, and what may leave the server.
// Run: node scripts/test-ai-accounts.mjs
// Dummy keys only — never put a real key in this public repo.
import { accountIdsFor, resolveKey, maskKey, checkKey, publicAccount, cleanLabel } from "../supabase/functions/ai-claude/accounts.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};

const KEY_A = "sk-ant-test-" + "a".repeat(24) + "AAAA";
const KEY_B = "sk-ant-test-" + "b".repeat(24) + "BBBB";
const ENV = "sk-ant-test-" + "e".repeat(24) + "EEEE";
const rows = [
  { id: "acc-a", label: "Company Claude", provider: "anthropic", api_key: KEY_A },
  { id: "acc-b", label: "Pilot team", provider: "anthropic", api_key: KEY_B },
];
const cfg = { accountId: "acc-a", featureAccounts: { quoteAssistant: "acc-b", callSummary: "" } };
const pick = (c, f, r = rows, env = ENV) => { const k = resolveKey(c, f, r, env); return [k.source, k.accountId, k.apiKey.slice(-4)]; };

check("ids: feature override first, then default, blanks dropped", accountIdsFor(cfg, "quoteAssistant"), ["acc-b", "acc-a"]);
check("ids: blank override falls to the default", accountIdsFor(cfg, "callSummary"), ["acc-a"]);
check("ids: nothing chosen", accountIdsFor({}, "x"), []);
check("feature override wins", pick(cfg, "quoteAssistant"), ["account", "acc-b", "BBBB"]);
check("other features use the default account", pick(cfg, "tenderQualification"), ["account", "acc-a", "AAAA"]);
check("deleted override account falls back to the default", pick(cfg, "quoteAssistant", [rows[0]]), ["account", "acc-a", "AAAA"]);
check("deleted default account falls back to the server secret", pick(cfg, "tenderQualification", []), ["secret", "", "EEEE"]);
check("no account chosen → server secret (existing setups keep working)", pick({}, "x"), ["secret", "", "EEEE"]);
check("nothing anywhere → none", pick({}, "x", [], ""), ["none", "", ""]);
check("unsupported provider row is skipped", pick({ accountId: "o" }, "x", [{ id: "o", provider: "openai", api_key: "sk-dummy-0000" }]), ["secret", "", "EEEE"]);
const GKEY = "test-gemini-dummy-" + "g".repeat(20) + "GGGG";
{
  const k = resolveKey({ accountId: "acc-a", featureAccounts: { businessCard: "g" } }, "businessCard", [...rows, { id: "g", label: "Company Gemini", provider: "gemini", api_key: GKEY }], ENV);
  check("a Gemini account is used with its provider", [k.source, k.provider, k.accountId, k.apiKey.slice(-4)], ["account", "gemini", "g", "GGGG"]);
}
check("the server secret is always a Claude key", resolveKey({}, "x", [], ENV).provider, "anthropic");

check("mask shows last 4 only", maskKey(KEY_A), "••••AAAA");
check("mask of a short value shows nothing", maskKey("abc"), "••••");
const pub = publicAccount({ ...rows[0], key_last4: "AAAA", created_by: "Test Admin", created_at: "2026-12-18T00:00:00Z" });
check("publicAccount never carries the key", [Object.keys(pub).includes("api_key"), JSON.stringify(pub).includes(KEY_A), pub.keyHint], [false, false, "••••AAAA"]);

check("checkKey accepts an Anthropic-shaped key", checkKey("anthropic", KEY_A), "");
check("checkKey rejects other shapes", checkKey("anthropic", "AIza-not-claude"), 'That does not look like an Anthropic API key (it starts with "sk-ant-").');
check("checkKey rejects pasted spaces", checkKey("anthropic", "sk-ant-abc def"), "The key has spaces in it. Copy it again from the Claude Console.");
check("checkKey rejects unsupported providers", checkKey("openai", KEY_A), 'Provider "openai" is not supported yet.');
check("checkKey accepts a Gemini key (live check decides)", checkKey("gemini", GKEY), "");
check("checkKey spots a Claude key pasted as Gemini", checkKey("gemini", KEY_A), 'That is a Claude key. Choose "Claude (Anthropic)" as the provider.');
check("checkKey rejects a Gemini key with spaces", checkKey("gemini", "abc def ghi jkl mno pqr"), "The key has spaces in it. Copy it again from Google AI Studio.");
check("checkKey rejects a too-short Gemini key", checkKey("gemini", "short"), "That key is too short. Copy it again from Google AI Studio.");
check("labels are tidied and capped", [cleanLabel("  Company   Claude "), cleanLabel("x".repeat(80)).length], ["Company Claude", 60]);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
