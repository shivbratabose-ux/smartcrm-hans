// ═══════════════════════════════════════════════════════════════════
// em-ingest pure logic — Email-to-CRM Activity Agent (Module B, E1)
// ═══════════════════════════════════════════════════════════════════
// Plain ESM with zero runtime imports so BOTH Deno (index.ts) and Node
// (scripts/test-email-agent.mjs) import this exact file — the tests
// exercise the shipped code, not a mirror.
//
// Everything here treats email content as UNTRUSTED DATA. Nothing in
// this module stores content; callers must not persist what these
// functions return beyond the fields the schema allows (see the
// deliberately-absent list in add_email_agent_v1.sql).

// ── Signature / quoted-history stripping (spec §2.4) ────────────────
// Heuristic, not perfect: the goal is to focus analysis on the fresh
// message and drop tracking/legal boilerplate. Quoted history is kept
// SEPARATELY (not discarded) so direction inference can look at it —
// it is never stored.
const SIG_MARKERS = [
  /^--\s*$/m,                       // RFC 3676 signature delimiter
  /^best regards[,.]?$/im,
  /^regards[,.]?$/im,
  /^thanks\s*&\s*regards[,.]?$/im,
  /^warm regards[,.]?$/im,
  /^sincerely[,.]?$/im,
  /^sent from my /im,
];
const QUOTE_MARKERS = [
  /^-{3,}\s*original message\s*-{3,}/im,
  /^_{5,}\s*$/m,                    // Outlook divider
  /^on .{5,80} wrote:\s*$/im,       // Gmail reply header
  /^from:\s.+$/im,                  // forwarded-header block
  /^>{1}\s?/m,                      // classic quote prefix
];
const DISCLAIMER_MARKERS = [
  /this e?-?mail (and any attachments? )?(is|are) confidential/i,
  /if you are not the intended recipient/i,
  /computer viruses can be transmitted/i,
];

export function splitEmailBody(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  // Find the earliest quote marker — everything after it is history.
  let cut = text.length;
  for (const re of QUOTE_MARKERS) {
    const m = re.exec(text);
    if (m && m.index < cut && m.index > 0) cut = m.index;
  }
  let fresh = text.slice(0, cut);
  const quoted = text.slice(cut);
  // Trim signature: cut at the earliest signature marker in the LOWER
  // HALF of the fresh text (a "Regards," in line 1 of a long mail is
  // content, not signature).
  let sigCut = fresh.length;
  for (const re of SIG_MARKERS) {
    const m = re.exec(fresh);
    if (m && m.index > fresh.length / 2 && m.index < sigCut) sigCut = m.index;
  }
  fresh = fresh.slice(0, sigCut);
  // Drop disclaimer paragraphs wholesale.
  fresh = fresh
    .split(/\n{2,}/)
    .filter(p => !DISCLAIMER_MARKERS.some(re => re.test(p)))
    .join("\n\n")
    .trim();
  return { fresh, quoted: quoted.trim() };
}

// ── Deterministic CRM identifier scan (spec §4, before any AI) ──────
// These formats are minted by the app itself, so a hit is near-certain:
// leads #FL-2026-001 · opps OPP-2026-042 (and O#FL-...) · quotes
// SQ/M000001/26-27 · tickets TK-001.
export const ID_PATTERNS = [
  { type: "lead",   re: /#?FL-\d{4}-\d{3,}/gi },
  { type: "opp",    re: /\bOPP-\d{4}-\d{3,}\b/gi },
  { type: "quote",  re: /\bSQ\/M\d{6}\/\d{2}-\d{2}/gi },
  { type: "ticket", re: /\bTK-\d{3,}\b/gi },
];

export function scanIdentifiers(text) {
  const found = [];
  const seen = new Set();
  for (const { type, re } of ID_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(String(text || ""))) !== null) {
      const value = m[0].toUpperCase().replace(/^#/, "");
      const key = `${type}:${value}`;
      if (!seen.has(key)) { seen.add(key); found.push({ type, value }); }
    }
  }
  return found;
}

// ── Matching bands (spec §4) — enforced in code, not prompt ─────────
// candidates: [{type, id, basis, confidence}] assembled by the caller
// from identifier hits, contact-email matches, unique-domain matches.
export function decideMatch(candidates, minAuto = 0.9) {
  const list = (candidates || []).filter(c => c && c.id);
  if (list.length === 0) return { status: "unmatched", match: null, candidates: [] };
  const sorted = [...list].sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
  const top = sorted[0];
  const rivals = sorted.filter(c => c !== top && (c.confidence || 0) >= (top.confidence || 0) - 0.05
    && !(c.type === top.type && c.id === top.id));
  // Multiple near-equal candidates → never guess (spec: request selection).
  if (rivals.length > 0 && (top.confidence || 0) < 0.95) {
    return { status: "needs_match", match: null, candidates: sorted.slice(0, 5) };
  }
  if ((top.confidence || 0) >= minAuto) return { status: "processed", match: top, candidates: sorted.slice(0, 5) };
  if ((top.confidence || 0) >= 0.7) return { status: "needs_match", match: null, candidates: sorted.slice(0, 5) };
  return { status: "unmatched", match: null, candidates: sorted.slice(0, 5) };
}

// ── Auto-update allowlist (spec §7 "permitted automatic updates") ───
// The writer refuses any field not named here, whatever the model says —
// a jailbroken output physically cannot mark an opp Won or touch money,
// owners, or consent fields, because no code path writes them.
export const AUTO_UPDATE_ALLOWLIST = new Set([
  "lead:lastContactDate", "lead:nextCall", "lead:temperature",
  "account:lastContactDate",
  "opp:lastActivityDate", "opp:nextStep",
  "contact:lastContactDate",
]);

export function filterAutoUpdates(updates, minConfidence = 0.9) {
  const applied = [];
  const rejected = [];
  for (const u of updates || []) {
    const key = `${u?.entityType}:${u?.field}`;
    if (!u || !u.entityId || !AUTO_UPDATE_ALLOWLIST.has(key)) { rejected.push({ ...u, why: "not allowlisted" }); continue; }
    if ((u.confidence || 0) < minConfidence) { rejected.push({ ...u, why: "low confidence" }); continue; }
    applied.push(u);
  }
  return { applied, rejected };
}

// ── Conditional updates (spec §7 "conditional", E3) ─────────────────
// Fields the agent may SUGGEST (never apply) when the email is explicit
// AND the admin has enabled the specific rule. Each carries the target
// table/column so approve-time application needs no second mapping.
// Values are lightly validated here; the human is the real validator.
export const CONDITIONAL_FIELDS = {
  "lead:stage":        { table: "leads",  column: "stage",        maxLen: 60 },
  "opp:stage":         { table: "opportunities",   column: "stage",        maxLen: 60 },
  "opp:closeDate":     { table: "opportunities",   column: "close_date",   isDate: true },
  "opp:probability":   { table: "opportunities",   column: "probability",  isInt: true },
  "quote:status":      { table: "quotations", column: "status",       maxLen: 60 },
  "account:priority":  { table: "accounts", column: "priority",   maxLen: 30 },
};

const condValueOk = (spec, v) => {
  const s = String(v ?? "").trim();
  if (!s) return false;
  if (spec.isDate) return /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (spec.isInt) { const n = Number(s); return Number.isInteger(n) && n >= 0 && n <= 100; }
  return s.length <= (spec.maxLen || 60);
};

// Splits the allowlist-rejected updates into suggestions (conditional
// field + rule enabled + value sane) and true drops. Won/Lost stage
// values are ALWAYS suggestions and ALWAYS high-impact, independent of
// rule config — spec §7 lists them under "never automatically" but §9
// says record + request approval, which is exactly a suggestion.
const WONLOST = /^(won|lost|closed[ _-]?won|closed[ _-]?lost)$/i;
export function splitConditionalUpdates(rejected, rules = {}) {
  const suggest = [];
  const drop = [];
  for (const u of rejected || []) {
    const key = `${u?.entityType}:${u?.field}`;
    const spec = CONDITIONAL_FIELDS[key];
    if (!spec || !u?.entityId || !condValueOk(spec, u.newValue)) { drop.push(u); continue; }
    const isWonLost = key.endsWith(":stage") && WONLOST.test(String(u.newValue).trim());
    const enabled = rules && rules[key] === true;
    if (!enabled && !isWonLost) { drop.push(u); continue; }
    suggest.push({ ...u, table: spec.table, column: spec.column, highImpact: isWonLost });
  }
  return { suggest, drop };
}

// §6 intents that signal a possible terminal outcome — surfaced as a
// high-impact suggestion even when the model proposed no field update,
// so a "your offer is approved, please proceed" email can never slip
// through as a mere activity.
export function highImpactFromIntent(intent, matchedType, matchedId) {
  const list = Array.isArray(intent) ? intent : [];
  if (matchedType !== "opp" || !matchedId) return null;
  if (list.includes("Opportunity won indication") || list.includes("Customer approval received") || list.includes("Order confirmation")) {
    return { entityType: "opp", entityId: matchedId, field: "stage", newValue: "Won",
      reason: "Email indicates approval/win — confirm before closing", confidence: 0.5,
      table: "opps", column: "stage", highImpact: true };
  }
  if (list.includes("Opportunity lost indication")) {
    return { entityType: "opp", entityId: matchedId, field: "stage", newValue: "Lost",
      reason: "Email indicates the opportunity is lost — confirm before closing", confidence: 0.5,
      table: "opps", column: "stage", highImpact: true };
  }
  return null;
}

// ── Output hygiene (spec §12 "do not include…") ─────────────────────
// The model is told not to echo content; this enforces it. A summary
// that smuggles a full quoted block or an email address fails closed
// into needs_match for human eyes.
export function summaryViolations(summary, { maxChars = 900 } = {}) {
  const s = String(summary || "");
  const v = [];
  if (s.length > maxChars) v.push("summary too long");
  if (/^-{3,}\s*original message/im.test(s) || /^>{1}\s?.+/m.test(s)) v.push("quoted thread in summary");
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(s)) v.push("email address in summary");
  if (/unsubscribe|click here|http[s]?:\/\/\S{40,}/i.test(s)) v.push("tracking-like content in summary");
  return v;
}

// Intent labels (spec §6) — the schema enum and queue filters share this.
export const INTENTS = [
  "New enquiry", "General follow-up", "Requirement received", "Quotation requested",
  "Quotation submitted", "Quotation revision requested", "Price negotiation",
  "Meeting requested", "Meeting confirmed", "Pending customer response",
  "Customer approval received", "Order confirmation", "Opportunity won indication",
  "Opportunity lost indication", "Service request", "Customer complaint",
  "Payment discussion", "Document request", "Internal action required",
  "Relationship-building communication", "Other",
];

// ── Graph message mapping (E2) ──────────────────────────────────────
// Converts a Microsoft Graph message resource into the neutral email
// payload em-ingest processes. Pure and provider-shaped so the poll
// loop stays a thin fetch-and-forward and this stays testable.

// Minimal HTML→text: Graph returns body.contentType "html" for most
// real mail. Tags out, entities decoded enough for analysis; layout
// fidelity is irrelevant because nothing is stored.
export function htmlToText(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function mapGraphMessage(msg) {
  const m = msg || {};
  const isHtml = (m.body?.contentType || "").toLowerCase() === "html";
  const allHeaders = m.internetMessageHeaders || [];
  const authHeader = allHeaders
    .find(h => (h?.name || "").toLowerCase() === "authentication-results");
  // Only the headers that mark machine-generated mail — kept in memory for
  // automatedReason(), never persisted.
  const autoHeaders = {};
  for (const h of allHeaders) {
    const n = String(h?.name || "").toLowerCase();
    if (AUTOMATED_HEADER_NAMES.has(n)) autoHeaders[n] = String(h?.value || "");
  }
  return {
    subject: String(m.subject || ""),
    autoHeaders,
    messageId: m.internetMessageId || m.id || "",
    receivedAt: m.receivedDateTime || "",
    fromAddress: m.from?.emailAddress?.address || m.sender?.emailAddress?.address || "",
    toAddresses: [
      ...(m.toRecipients || []), ...(m.ccRecipients || []),
    ].map(r => r?.emailAddress?.address).filter(Boolean),
    replyToAddresses: (m.replyTo || []).map(r => r?.emailAddress?.address).filter(Boolean),
    body: isHtml ? htmlToText(m.body?.content) : String(m.body?.content || ""),
    hasAttachments: !!m.hasAttachments,
    authenticationResults: authHeader?.value || "",
  };
}

// ── Machine-generated mail (shared mailbox hygiene) ─────────────────
// communication@ is also the From address for SmartCRM notifications
// (notify-leave), so out-of-office replies, bounces and our own
// notifications can land here. None of them is a customer interaction:
// skip before sender verification so they never reach the model.
// Returns a short reason code, or null for a normal email.
export const AUTOMATED_HEADER_NAMES = new Set([
  "auto-submitted", "precedence", "x-auto-response-suppress", "x-smartcrm-notification",
  "content-type", "x-ms-exchange-generated-message-source", "x-autoreply", "x-autorespond",
]);
const BOUNCE_SENDERS = /^(mailer-daemon|postmaster|microsoftexchange[0-9a-f]*)@/i;
const AUTO_SUBJECT = /^\s*(automatic reply|auto(matic)?[- ]?reply|autoreply|out of (the )?office|ooo\b)/i;
const BOUNCE_SUBJECT = /^\s*(undeliverable|undelivered mail|delivery status notification|mail delivery (failed|failure|subsystem)|returned mail|delivery has failed)/i;

export function automatedReason(email) {
  const h = email?.autoHeaders || {};
  const from = String(email?.fromAddress || "").trim();
  const subject = String(email?.subject || "");
  if (h["x-smartcrm-notification"]) return "smartcrm_notification";
  if (BOUNCE_SENDERS.test(from) || /multipart\/report/i.test(h["content-type"] || "") || BOUNCE_SUBJECT.test(subject)) return "bounce";
  const autoSubmitted = String(h["auto-submitted"] || "").trim().toLowerCase();
  if ((autoSubmitted && autoSubmitted !== "no") || h["x-autoreply"] || h["x-autorespond"]
    || /^(auto_reply|bulk|junk|list)$/i.test(String(h["precedence"] || "").trim()) || AUTO_SUBJECT.test(subject)) return "auto_reply";
  return null;
}

// ── Who sent it: shared sales mailbox + customer mail ───────────────
// By default only an active CRM user's email is processed (spec §2.1).
// A shared sales mailbox (e.g. sales@hansinfomatic.in) adds two senders
// that are not CRM users:
//   - the mailbox itself, when the first email goes out from it
//     ("trusted_mailbox", listed in EM_TRUSTED_SENDERS), and
//   - the customer, replying straight to it ("external"), accepted only
//     when EM_ACCEPT_CUSTOMER_MAIL is on AND the email deterministically
//     matches a CRM record (checked by the caller, before any AI call).
// Hans's own domains are never treated as customers.
export const INTERNAL_DOMAINS = ["hansinfomatic.com", "hanssupport.com", "hansinfomatic.in"];

const normAddr = (a) => String(a || "").trim().toLowerCase();
const domainOf = (a) => normAddr(a).split("@")[1] || "";

// "a@x.com, b@y.com; c@z.com" → ["a@x.com","b@y.com","c@z.com"]
export function parseAddressList(value) {
  return String(value || "").split(/[,;\s]+/).map(normAddr).filter(a => a.includes("@"));
}

export function isInternalAddress(addr, internalDomains = INTERNAL_DOMAINS) {
  return internalDomains.includes(domainOf(addr));
}

// employee | trusted_mailbox | external | internal_unknown
// isCrmUser: whether fromAddress belongs to an active CRM user (DB lookup
// done by the caller). An internal address that is not a CRM user
// (e.g. info@hansinfomatic.com) is never treated as a customer.
export function classifySender({ fromAddress, isCrmUser, trustedSenders = [], internalDomains = INTERNAL_DOMAINS }) {
  const from = normAddr(fromAddress);
  if (isCrmUser) return "employee";
  if (trustedSenders.map(normAddr).includes(from)) return "trusted_mailbox";
  if (isInternalAddress(from, internalDomains)) return "internal_unknown";
  return "external";
}

// Customer-side addresses worth matching against leads/contacts/accounts:
// everything except the capture mailbox, trusted senders and Hans domains.
// Deduped, order kept, capped.
export function externalAddresses(addresses, { mailbox = "", trustedSenders = [], internalDomains = INTERNAL_DOMAINS, cap = 10 } = {}) {
  const skip = new Set([normAddr(mailbox), ...trustedSenders.map(normAddr)]);
  const out = [];
  for (const a of addresses || []) {
    const n = normAddr(a);
    if (!n.includes("@") || skip.has(n) || isInternalAddress(n, internalDomains) || out.includes(n)) continue;
    out.push(n);
  }
  return out.slice(0, cap);
}

// For mail sent FROM the shared mailbox: which internal addresses may
// name the account owner it was sent for. Reply-To first (the drafts put
// the owner there), then To/CC. The caller keeps the first one that is
// an active CRM user.
export function ownerAddressCandidates(email, { mailbox = "", internalDomains = INTERNAL_DOMAINS } = {}) {
  const box = normAddr(mailbox);
  const out = [];
  for (const a of [...(email?.replyToAddresses || []), ...(email?.toAddresses || [])]) {
    const n = normAddr(a);
    if (n && n !== box && isInternalAddress(n, internalDomains) && !out.includes(n)) out.push(n);
  }
  return out;
}

// A customer email whose sender failed authentication is not trusted
// enough to write to the CRM (spoofed From). Microsoft 365 records the
// verdict in Authentication-Results; compauth is its composite result.
export function senderAuthFailed(authResults) {
  const s = String(authResults || "");
  return /\bdmarc=fail\b/i.test(s) || /\bcompauth=fail\b/i.test(s);
}

// ── Reply reminders (sales-mailbox ground rule 5) ───────────────────
// A customer's email opens a "reply to the customer" task for the
// record's owner, due EM_REPLY_SLA_HOURS (24) after it arrived. Any
// later email from Hans to that record (the owner, a colleague, or the
// shared mailbox) completes it. Still open after EM_REPLY_ESCALATE_HOURS
// (48) → an escalation task for EM_REPLY_ESCALATE_TO. Tasks are ordinary
// Planned activities, so they show in Activities → Overdue and in
// My Performance → Due today. No email content goes into them.
export const REPLY_TASK_PREFIX = "act_emr_";
export const ESCALATION_TASK_PREFIX = "act_eme_";

export function replyReminderSettings({ slaHours, escalateHours, escalateTo } = {}) {
  const num = (v, d) => {
    if (v === undefined || v === null || String(v).trim() === "") return d;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : d;
  };
  const sla = num(slaHours, 24);
  const esc = num(escalateHours, 48);
  const to = parseAddressList(escalateTo)[0] || "";
  return {
    enabled: sla > 0,
    slaHours: sla,
    escalateHours: esc,
    escalateTo: to,
    escalationEnabled: sla > 0 && !!to && esc > sla,
  };
}

// open = a customer wrote in; close = Hans wrote to the customer.
export function replyReminderAction(senderKind) {
  if (senderKind === "external") return "open";
  if (senderKind === "employee" || senderKind === "trusted_mailbox") return "close";
  return "none";
}

// The activities column that links a task to the matched record.
export function recordLinkColumn(entityType) {
  return { lead: "lead_id", opp: "opp_id", account: "account_id", contact: "contact_id" }[entityType] || null;
}

// Due slot `hours` after an ISO instant, in the CRM's local time
// (India, UTC+5:30), as the activities table stores it.
export function localDueSlot(isoTime, hours, tzOffsetMinutes = 330) {
  const t = Date.parse(String(isoTime || ""));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + Number(hours || 0) * 3600e3 + tzOffsetMinutes * 60e3).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
}

// One escalation per reply task, so the sweep can run every poll.
export function escalationTaskId(replyTaskId) {
  const s = String(replyTaskId || "");
  return s.startsWith(REPLY_TASK_PREFIX) ? ESCALATION_TASK_PREFIX + s.slice(REPLY_TASK_PREFIX.length) : null;
}

// ── Fingerprint (spec §4 dedupe, content-free) ──────────────────────
// HMAC-SHA256(messageId + "|" + mailbox) via WebCrypto — available in
// both Deno and Node ≥ 20 as globalThis.crypto.
export async function fingerprintEmail(messageId, mailbox, secret) {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw", enc.encode(String(secret || "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC", key, enc.encode(`${String(messageId || "")}|${String(mailbox || "")}`));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}
