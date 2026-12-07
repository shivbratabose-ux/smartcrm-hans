// Verifies the Email-to-CRM agent's pure processing logic — the SAME
// module the em-ingest edge function ships (no mirror to drift):
// signature/quote stripping, deterministic ID scan, matching bands,
// the auto-update allowlist, output hygiene, and the content-free
// fingerprint. Run: node scripts/test-email-agent.mjs  (npm run test:email)
import {
  splitEmailBody, scanIdentifiers, decideMatch,
  filterAutoUpdates, summaryViolations, fingerprintEmail, INTENTS,
  htmlToText, mapGraphMessage, automatedReason,
  splitConditionalUpdates, highImpactFromIntent, CONDITIONAL_FIELDS,
  parseAddressList, classifySender, externalAddresses, ownerAddressCandidates, senderAuthFailed,
  replyReminderSettings, replyReminderAction, recordLinkColumn, localDueSlot, escalationTaskId,
} from "../supabase/functions/em-ingest/logic.mjs";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n      expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`);
};

console.log("— body splitting —");
const mail = `Hi Rajesh,

Please share the revised quotation for 10 containers by 3 September.

Regards,
Priya Sharma
ABC Logistics
This email and any attachments are confidential.

On 26 Aug 2026, Rajesh <rajesh@hansinfomatic.com> wrote:
> Sure, sending shortly.
> Ref OPP-2026-042`;
const { fresh, quoted } = splitEmailBody(mail);
check("fresh keeps the ask", fresh.includes("revised quotation for 10 containers"), true);
check("fresh drops quoted history", fresh.includes("sending shortly"), false);
check("fresh drops disclaimer", /confidential/i.test(fresh), false);
check("signature trimmed", fresh.includes("Priya Sharma"), false);
check("quoted history preserved separately", quoted.includes("OPP-2026-042"), true);
check("greeting-line Regards is content, not signature",
  splitEmailBody("Regards to your team.\nWe accept the offer for 5 sites.\nMore text here to pad the body length out.").fresh.includes("We accept"), true);

console.log("— identifier scan —");
check("all four id formats", scanIdentifiers("re #FL-2026-001 and OPP-2026-042, quote SQ/M000123/26-27, ticket TK-017"),
  [{ type: "lead", value: "FL-2026-001" }, { type: "opp", value: "OPP-2026-042" },
   { type: "quote", value: "SQ/M000123/26-27" }, { type: "ticket", value: "TK-017" }]);
check("dedupes repeats", scanIdentifiers("OPP-2026-042 again OPP-2026-042").length, 1);
check("ignores lookalikes", scanIdentifiers("FLIGHT-2026-001 STOPP-2026-042").length, 0);

console.log("— matching bands —");
check("id hit auto-links", decideMatch([{ type: "opp", id: "x", basis: "explicit id", confidence: 0.95 }]).status, "processed");
check("0.8 needs review", decideMatch([{ type: "account", id: "a", basis: "domain", confidence: 0.8 }]).status, "needs_match");
check("0.5 unmatched", decideMatch([{ type: "account", id: "a", basis: "name", confidence: 0.5 }]).status, "unmatched");
check("near-tie never guesses", decideMatch([
  { type: "account", id: "a1", basis: "domain", confidence: 0.9 },
  { type: "account", id: "a2", basis: "domain", confidence: 0.88 },
]).status, "needs_match");
check("explicit id beats a rival", decideMatch([
  { type: "opp", id: "o1", basis: "explicit id", confidence: 0.97 },
  { type: "account", id: "a1", basis: "domain", confidence: 0.93 },
]).status, "processed");
check("empty → unmatched", decideMatch([]).status, "unmatched");

console.log("— auto-update allowlist —");
const { applied, rejected } = filterAutoUpdates([
  { entityType: "lead", entityId: "l1", field: "nextCall", newValue: "2026-09-02", confidence: 0.95 },
  { entityType: "opp", entityId: "o1", field: "stage", newValue: "Won", confidence: 0.99 },       // forbidden
  { entityType: "opp", entityId: "o1", field: "value", newValue: "9999", confidence: 0.99 },      // forbidden
  { entityType: "account", entityId: "a1", field: "doNotContact", newValue: "No", confidence: 1 },// forbidden
  { entityType: "opp", entityId: "o1", field: "nextStep", newValue: "send quote", confidence: 0.6 }, // low conf
]);
check("allowlisted + confident applies", applied.map(u => u.field), ["nextCall"]);
check("Won/value/consent/low-conf all refused", rejected.length, 4);

console.log("— output hygiene —");
check("clean summary passes", summaryViolations("Priya asked for a revised quotation for 10 containers by 3 Sep. Rajesh to send it."), []);
check("email address caught", summaryViolations("Reach priya@abc.com for details").includes("email address in summary"), true);
check("quoted block caught", summaryViolations("--- Original Message ---\n> hi").includes("quoted thread in summary"), true);

console.log("— fingerprint —");
const f1 = await fingerprintEmail("<msg1@mail>", "communication@hansinfomatic.com", "s3cret");
const f2 = await fingerprintEmail("<msg1@mail>", "communication@hansinfomatic.com", "s3cret");
const f3 = await fingerprintEmail("<msg2@mail>", "communication@hansinfomatic.com", "s3cret");
check("deterministic", f1 === f2, true);
check("distinct per message", f1 === f3, false);
check("hex sha256 length", f1.length, 64);
check("content never enters fingerprint input", /msg1/.test(f1), false);

console.log("— intents —");
check("spec §6 label count", INTENTS.length, 21);

console.log("— Graph message mapping (E2) —");
check("html→text strips tags, keeps content",
  htmlToText("<div>Please send <b>rates</b> for<br>10 containers.</div><style>p{color:red}</style>"),
  "Please send rates for\n10 containers.");
check("entities decoded", htmlToText("Rates &amp; terms &lt;attached&gt;"), "Rates & terms <attached>");
const graphMsg = {
  id: "AAMk123",
  internetMessageId: "<abc@mail.example>",
  receivedDateTime: "2026-08-27T09:30:00Z",
  from: { emailAddress: { address: "Rep@HansInfomatic.com" } },
  toRecipients: [{ emailAddress: { address: "customer@abc.com" } }],
  ccRecipients: [{ emailAddress: { address: "communication@hansinfomatic.com" } }],
  body: { contentType: "html", content: "<p>Re OPP-2026-042: approved.</p>" },
  hasAttachments: true,
  internetMessageHeaders: [
    { name: "Authentication-Results", value: "spf=pass dkim=pass dmarc=pass" },
  ],
};
const mapped = mapGraphMessage(graphMsg);
check("prefers internetMessageId over Graph id", mapped.messageId, "<abc@mail.example>");
check("from address extracted", mapped.fromAddress, "Rep@HansInfomatic.com");
check("to + cc merged", mapped.toAddresses, ["customer@abc.com", "communication@hansinfomatic.com"]);
check("html body converted", mapped.body, "Re OPP-2026-042: approved.");
check("auth-results header found case-insensitively", mapped.authenticationResults, "spf=pass dkim=pass dmarc=pass");
check("attachments flagged", mapped.hasAttachments, true);
check("plain-text body passes through", mapGraphMessage({ body: { contentType: "text", content: "plain body" } }).body, "plain body");
check("empty message maps safely", mapGraphMessage(null).messageId, "");

console.log("— conditional suggestions (E3) —");
const mkU = (entityType, field, newValue, confidence = 0.9) =>
  ({ entityType, entityId: "x1", field, newValue, reason: "email says so", confidence });
// rule disabled → drop (except Won/Lost)
check("disabled rule drops", splitConditionalUpdates([mkU("opp", "closeDate", "2026-09-30")], {}).suggest.length, 0);
check("enabled rule suggests",
  splitConditionalUpdates([mkU("opp", "closeDate", "2026-09-30")], { "opp:closeDate": true }).suggest.length, 1);
check("bad date never suggests",
  splitConditionalUpdates([mkU("opp", "closeDate", "next week")], { "opp:closeDate": true }).suggest.length, 0);
check("probability bounds enforced",
  splitConditionalUpdates([mkU("opp", "probability", "250")], { "opp:probability": true }).suggest.length, 0);
const wonSplit = splitConditionalUpdates([mkU("opp", "stage", "Won")], {}); // rules ALL OFF
check("Won suggests even with all rules off", wonSplit.suggest.length, 1);
check("Won is high-impact", wonSplit.suggest[0].highImpact, true);
check("ordinary stage change respects rule gate",
  splitConditionalUpdates([mkU("opp", "stage", "Negotiation")], {}).suggest.length, 0);
check("non-conditional junk drops",
  splitConditionalUpdates([mkU("account", "owner", "u_someone")], { "account:owner": true }).suggest.length, 0);
check("suggestion carries table/column for approve-time apply",
  splitConditionalUpdates([mkU("lead", "stage", "SQL")], { "lead:stage": true }).suggest[0].table, "leads");

check("won-intent raises high-impact suggestion",
  highImpactFromIntent(["Opportunity won indication"], "opp", "o1")?.newValue, "Won");
check("approval intent too",
  highImpactFromIntent(["Customer approval received"], "opp", "o1")?.newValue, "Won");
check("lost-intent", highImpactFromIntent(["Opportunity lost indication"], "opp", "o1")?.newValue, "Lost");
check("no opp match → no intent suggestion", highImpactFromIntent(["Opportunity won indication"], "account", "a1"), null);
check("neutral intent → null", highImpactFromIntent(["General follow-up"], "opp", "o1"), null);
check("conditional map has no owner/value/consent entries",
  Object.keys(CONDITIONAL_FIELDS).some(k => /owner|value|consent|doNotContact/i.test(k)), false);

console.log("— auto-replies / bounces / own notifications (shared mailbox) —");
const g = (headers, extra = {}) => mapGraphMessage({ internetMessageId: "m1", from: { emailAddress: { address: "rep@hansinfomatic.com" } },
  body: { contentType: "text", content: "hi" }, internetMessageHeaders: headers, ...extra });
check("normal email → null", automatedReason(g([{ name: "Authentication-Results", value: "spf=pass" }], { subject: "Re: quote for Acme" })), null);
check("Auto-Submitted: auto-replied", automatedReason(g([{ name: "Auto-Submitted", value: "auto-replied" }])), "auto_reply");
check("Auto-Submitted: no is a person", automatedReason(g([{ name: "Auto-Submitted", value: "no" }])), null);
check("Automatic reply subject", automatedReason(g([], { subject: "Automatic reply: Leave request: Ravi" })), "auto_reply");
check("Out of Office subject", automatedReason(g([], { subject: "Out of Office: back Monday" })), "auto_reply");
check("Precedence: bulk", automatedReason(g([{ name: "Precedence", value: "bulk" }])), "auto_reply");
check("NDR from postmaster", automatedReason({ fromAddress: "postmaster@hansinfomatic.com", subject: "x" }), "bounce");
check("NDR multipart/report", automatedReason(g([{ name: "Content-Type", value: "multipart/report; report-type=delivery-status" }])), "bounce");
check("Undeliverable subject", automatedReason(g([], { subject: "Undeliverable: Leave approved" })), "bounce");
check("SmartCRM's own notification", automatedReason(g([{ name: "X-SmartCRM-Notification", value: "leave" }])), "smartcrm_notification");
check("only marker headers kept in memory", Object.keys(g([{ name: "Received", value: "x" }, { name: "Auto-Submitted", value: "auto-replied" }]).autoHeaders), ["auto-submitted"]);
check("subject containing 'reply' mid-line is not automated", automatedReason(g([], { subject: "Please reply with the PO" })), null);

console.log("— shared sales mailbox + customer mail —");
const SALES = "sales@hansinfomatic.in";
check("address list parses commas, semicolons, case",
  parseAddressList(" Sales@HansInfomatic.in; ops@x.com ,not-an-address"), ["sales@hansinfomatic.in", "ops@x.com"]);
check("empty address list", parseAddressList(undefined), []);
check("CRM user is an employee whatever the address",
  classifySender({ fromAddress: "rep@hansinfomatic.com", isCrmUser: true, trustedSenders: [SALES] }), "employee");
check("listed shared mailbox is trusted",
  classifySender({ fromAddress: "SALES@hansinfomatic.in", isCrmUser: false, trustedSenders: [SALES] }), "trusted_mailbox");
check("shared mailbox NOT listed is just an unknown internal sender",
  classifySender({ fromAddress: SALES, isCrmUser: false, trustedSenders: [] }), "internal_unknown");
check("non-user on a Hans domain is never a customer",
  classifySender({ fromAddress: "info@hanssupport.com", isCrmUser: false, trustedSenders: [SALES] }), "internal_unknown");
check("outside address is external",
  classifySender({ fromAddress: "anup.bhatnagar@akasaair.com", isCrmUser: false, trustedSenders: [SALES] }), "external");
check("customer-side addresses drop mailbox, Hans domains, dupes",
  externalAddresses(["Customer@ABC.com", SALES, "lotak@hansinfomatic.com", "amit@hanssupport.com", "customer@abc.com", "cc@abc.com"],
    { mailbox: SALES, trustedSenders: [SALES] }),
  ["customer@abc.com", "cc@abc.com"]);
check("customer-side addresses capped", externalAddresses(Array.from({ length: 15 }, (_, i) => `p${i}@x.com`)).length, 10);
check("owner candidates: Reply-To first, then To/CC, internal only, mailbox skipped",
  ownerAddressCandidates({
    replyToAddresses: ["Lotak@hansinfomatic.com", SALES],
    toAddresses: ["anup@akasaair.com", "hansinfo@hansinfomatic.com", "lotak@hansinfomatic.com"],
  }, { mailbox: SALES }),
  ["lotak@hansinfomatic.com", "hansinfo@hansinfomatic.com"]);
check("owner candidates from an empty email", ownerAddressCandidates({}, { mailbox: SALES }), []);
check("DMARC fail rejects", senderAuthFailed("spf=fail smtp.mailfrom=x.com; dkim=none; dmarc=fail action=none"), true);
check("Microsoft compauth fail rejects", senderAuthFailed("dmarc=none action=none; compauth=fail reason=001"), true);
check("passing auth is fine", senderAuthFailed("spf=pass; dkim=pass; dmarc=pass action=none; compauth=pass reason=100"), false);
check("missing auth header is not a failure", senderAuthFailed(""), false);
check("Graph Reply-To mapped", mapGraphMessage({ replyTo: [{ emailAddress: { address: "lotak@hansinfomatic.com" } }, { emailAddress: { address: SALES } }] }).replyToAddresses,
  ["lotak@hansinfomatic.com", SALES]);
check("no Reply-To maps to empty list", mapGraphMessage({}).replyToAddresses, []);
check("first-email footer ref is found by the id scan",
  scanIdentifiers("If this isn't a priority...\nRef: FL-2026-1365, FL-2026-1471"),
  [{ type: "lead", value: "FL-2026-1365" }, { type: "lead", value: "FL-2026-1471" }]);

console.log("— reply reminders —");
check("defaults: 24 h reply, 48 h escalation, escalation off without an address",
  replyReminderSettings({}),
  { enabled: true, slaHours: 24, escalateHours: 48, escalateTo: "", escalationEnabled: false });
check("escalation on with an address (normalised)",
  replyReminderSettings({ escalateTo: " Shivbrata.Bose@hansinfomatic.com " }).escalationEnabled, true);
check("escalate-to keeps only the first address",
  replyReminderSettings({ escalateTo: "a@hansinfomatic.com, b@hansinfomatic.com" }).escalateTo, "a@hansinfomatic.com");
check("SLA 0 turns reminders and escalation off",
  replyReminderSettings({ slaHours: "0", escalateTo: "a@hansinfomatic.com" }),
  { enabled: false, slaHours: 0, escalateHours: 48, escalateTo: "a@hansinfomatic.com", escalationEnabled: false });
check("garbage hours fall back to defaults",
  [replyReminderSettings({ slaHours: "abc", escalateHours: "-5" }).slaHours, replyReminderSettings({ slaHours: "abc", escalateHours: "-5" }).escalateHours], [24, 48]);
check("escalation no later than the reply deadline is off",
  replyReminderSettings({ slaHours: "24", escalateHours: "24", escalateTo: "a@hansinfomatic.com" }).escalationEnabled, false);
check("customer email opens a reminder", replyReminderAction("external"), "open");
check("owner's email closes it", replyReminderAction("employee"), "close");
check("shared mailbox's email closes it", replyReminderAction("trusted_mailbox"), "close");
check("unknown internal sender does nothing", replyReminderAction("internal_unknown"), "none");
check("record link columns",
  ["lead", "opp", "account", "contact", "ticket"].map(recordLinkColumn),
  ["lead_id", "opp_id", "account_id", "contact_id", null]);
check("due 24 h later in IST", localDueSlot("2026-12-07T10:00:00Z", 24), { date: "2026-12-08", time: "15:30" });
check("late-evening UTC lands on the next IST day", localDueSlot("2026-12-07T20:00:00Z", 0), { date: "2026-12-08", time: "01:30" });
check("bad timestamp gives no due slot", localDueSlot("not a date", 24), null);
check("escalation id mirrors the reply task id", escalationTaskId("act_emr_0123456789ab"), "act_eme_0123456789ab");
check("non-reply task has no escalation id", escalationTaskId("act_emt_0123456789ab_0"), null);

console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"} — ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
