// Tests quote history: snapshots, the before → after comparison (fields,
// line items, totals, terms), the timeline across revisions, and the local
// test-mode recorder. All names are made up.
// Run: node scripts/test-quote-history.mjs
import {
  snapshotOf, sameValue, lineOf, diffLines, diffText, termsTextOf, diffQuotes, summarizeDiff, linesSummary,
  versionNote, buildTimeline, whoLabel, recordLocalVersions, localVersionsFor, fmtLakh, fmtMoney, valueText, words, NOISE_COLUMNS,
} from "../src/lib/quotation/quoteHistory.js";
import fs from "node:fs";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n      expected ${JSON.stringify(want)}\n      got      ${JSON.stringify(got)}`}`);
};

// A pricing-engine quote (as the Hans builder saves it) and a custom one.
const engine = {
  id: "q_t1", quoteNo: "HI/QT/TEST/001", version: 1, title: "Test Freight Co", status: "Draft", approvalStatus: "Pending",
  accountId: "acc_t1", owner: "u_se", currency: "INR", validity: "30 Days", expiryDate: "2026-12-31",
  subtotal: 4.2, discount: 0.42, taxAmount: 0.68, total: 4.46,
  items: [
    { lineNo: 1, productCode: "AMS-OCEAN", name: "AMS Ocean", qty: 10, months: 12, unitPriceResolved: 2500, discountPct: 10, lineTotal: 270000 },
    { lineNo: 2, productCode: "IMPL", name: "Implementation", qty: 1, months: 1, unitPriceResolved: 150000, discountPct: 0, lineTotal: 150000 },
  ],
  hans: { termsText: "1. Prices exclude GST.\n2. Valid for 30 days.\n3. Payment 30 days from invoice.", saleMode: { mode: "subscription" } },
  changeLog: [{ id: "c1", at: "2026-12-01T10:00:00Z", by: "u_se", field: "", from: "", to: "created", note: "" }],
  emailLog: [], acceptToken: "tok_x", updatedAt: "2026-12-01T10:00:00Z", _syncedAt: "2026-12-01T10:00:01Z",
};

console.log("\nSnapshots leave out logs, tokens and app-internal fields");
const snap = snapshotOf(engine);
check("no change log / e-mail log / token / sync stamp", ["changeLog", "emailLog", "acceptToken", "updatedAt", "_syncedAt"].filter((k) => k in snap), []);
check("quoted content kept", [snap.items.length, snap.total, snap.hans.termsText.length > 0], [2, 4.46, true]);
check("database column names left out too", snapshotOf({ id: "x", change_log: [], accept_token: "t", updated_at: "now", total: 1 }), { id: "x", total: 1 });
check("the SQL trigger leaves out the same columns", (() => {
  const sql = fs.readFileSync(new URL("../supabase/quotation_versions_v1.sql", import.meta.url), "utf8");
  const m = sql.match(/SELECT r - ARRAY\[([\s\S]*?)\]::text\[\]/);
  return m ? m[1].match(/'([a-z_]+)'/g).map((s) => s.slice(1, -1)) : null;
})(), NOISE_COLUMNS);

console.log("\nValues compare as people read them");
check("blank equals blank", [sameValue("", null), sameValue(undefined, []), sameValue({}, "")], [true, true, true]);
check("'5' equals 5", sameValue("5", 5), true);
check("0 and false read as blank (the database stores an empty number as 0)", [sameValue(0, ""), sameValue(false, undefined), sameValue(0, 5)], [true, true, false]);
check("one instant, two time-stamp forms", [sameValue("2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00+00:00"), sameValue("2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z")], [true, false]);
check("objects by content, any key order", sameValue({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 }), true);

console.log("\nLine items: engine and custom quotes read the same way");
check("engine line", lineOf(engine.items[0]), { key: "AMS-OCEAN", name: "AMS Ocean", code: "AMS-OCEAN", description: "", qty: 10, months: 12, unitPrice: 2500, discount: "10%", lineTotal: 270000 });
check("custom line", lineOf({ description: "Support hours", qty: 5, unitPrice: 2000, amount: 10000, discountType: "pct", discountValue: 5 }),
  { key: "Support hours", name: "Support hours", code: "", description: "", qty: 5, months: "", unitPrice: 2000, discount: "5%", lineTotal: 10000 });

const v2 = JSON.parse(JSON.stringify(engine));
v2.items[0].qty = 12; v2.items[0].lineTotal = 324000;                       // qty up
v2.items.splice(1, 1);                                                     // implementation removed
v2.items.push({ lineNo: 2, productCode: "TRAIN", name: "Training", qty: 2, months: 1, unitPriceResolved: 20000, discountPct: 0, lineTotal: 40000 });
const rows = diffLines(engine.items, v2.items);
check("qty change found on the matching line", rows.filter((r) => r.change === "changed").map((r) => [r.name, r.fields]), [["AMS Ocean", ["qty", "lineTotal"]]]);
check("removed and added lines", rows.map((r) => `${r.change}:${r.name}`), ["changed:AMS Ocean", "added:Training", "removed:Implementation"]);
check("same code twice matched in order", diffLines([{ productCode: "A", qty: 1 }, { productCode: "A", qty: 2 }], [{ productCode: "A", qty: 1 }, { productCode: "A", qty: 3 }]).map((r) => r.change), ["same", "changed"]);
check("added line sits after the line it follows", diffLines([{ productCode: "A" }, { productCode: "C" }], [{ productCode: "A" }, { productCode: "B" }, { productCode: "C" }]).map((r) => r.code), ["A", "B", "C"]);
check("lines summary", linesSummary(rows), "1 line added, 1 line removed, 1 line changed");
// Review on PR 375: a description-only edit of a catalogue-linked line.
const described = JSON.parse(JSON.stringify(engine));
described.items[0].description = "Manifest filing for ocean consol, per HBL";
const descRows = diffLines(engine.items, described.items);
check("description-only edit of a catalogue line is a change", [descRows[0].change, descRows[0].fields], ["changed", ["description"]]);
check("…and the comparison and local history see it", [diffQuotes(engine, described).hasChanges, recordLocalVersions(recordLocalVersions({}, [engine], { at: "2026-12-01T10:00:00Z" }).store, [described], { by: "u_se" }).changed], [true, true]);

console.log("\nTerms: line-by-line");
check("engine quote uses the edited T&C text", termsTextOf(engine).split("\n").length, 3);
check("array terms (database column) joined", termsTextOf({ terms: ["One", "Two"] }), "One\nTwo");
check("typed terms read as the database stores them", termsTextOf({ terms: "Payment 30 days; GST extra" }), termsTextOf({ terms: ["Payment 30 days", "GST extra"] }));
check("one line edited", diffText("a\nb\nc", "a\nB\nc").map((o) => `${o.op}:${o.text}`), ["same:a", "del:b", "add:B", "same:c"]);
check("line added at the end", diffText("a", "a\nz").map((o) => o.op), ["same", "add"]);

console.log("\nThe comparison of two quote states");
v2.status = "Sent"; v2.approvalStatus = "Approved"; v2.total = 4.92; v2.discount = 0.3;
v2.hans.termsText = "1. Prices exclude GST.\n2. Valid for 15 days.\n3. Payment 30 days from invoice.";
v2.changeLog = [...engine.changeLog, { id: "c2", by: "u_md", field: "approvalStatus", from: "Pending", to: "Approved", note: "Approved: 3-year term" }];
v2.emailLog = [{ id: "e1" }]; v2.acceptToken = "tok_y";
const d = diffQuotes(engine, v2);
check("changed fields", d.fields.map((f) => f.key), ["status", "approvalStatus"]);
check("changed totals", d.totals.map((t) => [t.key, t.before, t.after]), [["discount", 0.42, 0.3], ["total", 4.46, 4.92]]);
check("terms changed", [d.terms.changed, d.terms.ops.filter((o) => o.op !== "same").map((o) => o.text)], [true, ["2. Valid for 30 days.", "2. Valid for 15 days."]]);
check("logs and tokens are not changes", d.other.map((o) => o.key), []);
check("summary", summarizeDiff(d), "Status Draft → Sent · Approval Pending → Approved · 1 line added, 1 line removed, 1 line changed · Total ₹4.46L → ₹4.92L · Terms edited");
check("nothing changed", [diffQuotes(engine, { ...engine, emailLog: [{}], acceptToken: "new" }).hasChanges, summarizeDiff(diffQuotes(engine, engine))], [false, "No change to the quoted content"]);
// Review on PR 375: marking an accepted quote FINAL (locked for contract).
const accepted1 = { ...engine, status: "Accepted" }, finalised = { ...accepted1, isFinal: true };
const dFinal = diffQuotes(accepted1, finalised);
check("marking FINAL is a change, shown as a field", [dFinal.hasChanges, dFinal.fields.map((f) => f.key)], [true, ["isFinal"]]);
check("…summarised and kept in local history", [summarizeDiff(dFinal), recordLocalVersions(recordLocalVersions({}, [accepted1], { at: "2026-12-01T10:00:00Z" }).store, [finalised], { by: "u_md" }).changed], ["Marked FINAL (locked)", true]);
check("pricing-builder setting change shows", diffQuotes(engine, { ...engine, hans: { ...engine.hans, saleMode: { mode: "one_time" } } }).other.map((o) => [o.key, o.label]), [["hans.saleMode", "Sale mode"]]);
check("builder copies of the totals are not repeated", diffQuotes(engine, { ...engine, hans: { ...engine.hans, grandTotal: 1, cgst: 2 } }).other, []);
check("values in words", [valueText({ mode: "subscription", frequency: "Monthly" }), valueText([{ name: "With the order", pct: 100 }]), valueText(true), valueText(270000)], ["mode: subscription, frequency: Monthly", "With the order 100", "Yes", "2,70,000"]);
check("a labelled object reads as its label", valueText({ index: 0, key: "sales_head", label: "Line Manager", discountPct: 15 }), "Line Manager");
check("a timestamp reads as a date, not ISO", /^\d{4}-/.test(valueText("2026-12-18T11:47:27.673Z")), false);
check("field labels in words", words("billingAddressSnapshot"), "Billing address snapshot");
check("database-only column not flagged against an app row", diffQuotes({ ...snap, tax_rate: 18 }, engine).hasChanges, false);
check("money formats", [fmtLakh(4.46), fmtLakh(1.5, "USD"), fmtMoney(270000), fmtLakh("")], ["₹4.46L", "$1.5L", "₹2,70,000", "—"]);

console.log("\nWhy and who");
check("note from the change-log entry written with the save", versionNote(engine, v2), "Approved: 3-year term");
check("entry with no note → field: from → to", versionNote(engine, { changeLog: [...engine.changeLog, { field: "status", from: "Sent", to: "Accepted" }] }), "status: Sent → Accepted");
check("no new entry → no note", versionNote(engine, engine), "");
check("who", [whoLabel("u_se", (id) => ({ u_se: "Test Sales Executive" })[id]), whoLabel("customer"), whoLabel("")], ["Test Sales Executive", "Customer (accept link)", "Outside the app"]);

console.log("\nTimeline across a revision chain");
const rev = { ...JSON.parse(JSON.stringify(v2)), id: "q_t1_r2", version: 2, supersedesQuoteId: "q_t1", status: "Draft", total: 5.1 };
const versions = [
  { id: 2, quoteId: "q_t1", changedAt: "2026-12-02T10:00:00Z", changedBy: "u_md", kind: "changed", note: "", snapshot: snapshotOf(v2) },
  { id: 1, quoteId: "q_t1", changedAt: "2026-12-01T10:00:00Z", changedBy: "u_se", kind: "created", note: "", snapshot: snapshotOf(engine) },
];
const tl = buildTimeline([v2, rev], versions);
check("oldest first; a revision with no history shows as it stands", tl.map((e) => `${e.quoteId}:${e.kind}`), ["q_t1:created", "q_t1:changed", "q_t1_r2:current"]);
check("first entry", tl[0].summary, "Quote created");
check("revision step says so", tl[2].summary.startsWith("Revised from v1 · "), true);
check("row moved on since its last recorded state → 'current' entry", buildTimeline([{ ...v2, total: 9 }], versions).map((e) => e.kind), ["created", "changed", "current"]);
check("unchanged saves marked", buildTimeline([engine], [versions[1], { ...versions[1], id: 3, changedAt: "2026-12-03T10:00:00Z", kind: "changed" }]).map((e) => e.unchanged), [false, true]);
check("baseline wording", buildTimeline([engine], [{ ...versions[1], kind: "baseline", changedBy: "" }])[0].summary, "History starts here");
// A snapshot as it comes back from the database (to_jsonb + toCamel) for the
// row the app holds right after a save: other time-stamp form, terms split
// into a list, empty numbers as 0, columns the app never sets.
const custom = { id: "q_c1", quoteNo: "HI/QT/TEST/002", version: 1, status: "Sent", approvalStatus: "Approved", approvedAt: "2026-12-02T09:30:00.000Z",
  approvalRequestedAt: "2026-12-02T09:00:00.000Z", terms: "Payment 30 days; GST extra", creditDays: "", discount: "", total: 1.2,
  items: [{ description: "Support hours", qty: 5, unitPrice: 2000, amount: 10000 }], changeLog: [], emailLog: [] };
const dbShaped = { ...snapshotOf(custom), approvedAt: "2026-12-02T09:30:00+00:00", approvalRequestedAt: "2026-12-02T09:00:00+00:00",
  terms: ["Payment 30 days", "GST extra"], creditDays: 0, discount: 0, tax_rate: 0, sentDate: null };
check("database snapshot of the same quote → no phantom 'Now' entry", buildTimeline([custom], [{ id: 7, quoteId: "q_c1", changedAt: "2026-12-02T09:30:00Z", changedBy: "u_md", kind: "changed", note: "", snapshot: dbShaped }]).map((e) => e.kind), ["changed"]);
check("…and the engine quote likewise", buildTimeline([{ ...engine, approvalRequestedAt: "2026-12-01T10:00:00.000Z" }], [{ ...versions[1], snapshot: { ...snapshotOf(engine), approvalRequestedAt: "2026-12-01T10:00:00+00:00", creditDays: 0 } }]).map((e) => e.kind), ["created"]);
check("a quote with no history at all still opens", buildTimeline([engine], []).map((e) => [e.kind, e.summary]), [["current", "As it stands now"]]);

console.log("\nLocal test mode: snapshots kept in the browser");
let r = recordLocalVersions({}, [engine], { by: "u_se", at: "2026-12-01T10:00:00Z" });
check("first run: existing quotes recorded as baseline", [r.changed, r.store.quotes.q_t1.map((e) => [e.kind, e.changedBy])], [true, [["baseline", ""]]]);
let r2 = recordLocalVersions(r.store, [{ ...engine, emailLog: [{ id: "x" }] }], { by: "u_se", at: "2026-12-01T11:00:00Z" });
check("log-only change not recorded", r2.changed, false);
r2 = recordLocalVersions(r.store, [v2], { by: "u_md", at: "2026-12-02T10:00:00Z", prevQuotes: [engine] });
check("content change recorded with who and why", r2.store.quotes.q_t1.slice(-1).map((e) => [e.kind, e.changedBy, e.note]), [["changed", "u_md", "Approved: 3-year term"]]);
const accepted = { ...v2, status: "Accepted", changeLog: [...v2.changeLog, { by: "customer", field: "status", from: "Sent", to: "Accepted", note: "Accepted by customer" }] };
const r3 = recordLocalVersions(r2.store, [accepted], { by: "u_se", at: "2026-12-03T10:00:00Z", prevQuotes: [v2] });
check("accept link credited to the customer", r3.store.quotes.q_t1.slice(-1)[0].changedBy, "customer");
const r4 = recordLocalVersions(r3.store, [accepted, { ...engine, id: "q_new" }], { by: "u_se", at: "2026-12-04T10:00:00Z" });
check("a quote added later is 'created'", r4.store.quotes.q_new.map((e) => e.kind), ["created"]);
check("versions for chosen quotes", localVersionsFor(r4.store, ["q_new"]).length, 1);
check("a quote saved after an empty first run is 'created'", recordLocalVersions(recordLocalVersions({}, [], { at: "2026-12-01T09:00:00Z" }).store, [engine], { by: "u_se" }).store.quotes.q_t1.map((e) => e.kind), ["created"]);

console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"} — ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
