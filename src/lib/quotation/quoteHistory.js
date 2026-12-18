// Quote history: a snapshot of every saved state of a quote, and a
// before → after comparison of any two. Pure (no React, no Supabase), tested
// in scripts/test-quote-history.mjs.
//
// On the live CRM the snapshots are written by a database trigger into
// quotation_versions (supabase/quotation_versions_v1.sql), so every save is
// caught whichever screen made it, including the customer's accept link.
// In local test mode (no database) the app keeps the same snapshots in this
// browser (recordLocalVersions).
//
// A "revision" (Revise → v2, v3 …) is a separate quote row; the History panel
// lists the saves of every revision in the chain, so v1 can be compared with v2.

// Left out of a snapshot: logs, tokens and housekeeping that change without
// the quoted content changing. Keep in step with `noise` in the SQL trigger.
export const NOISE_COLUMNS = [
  "updated_at", "created_at", "change_log", "email_log", "last_reminder_at", "accept_token",
  "attachments", "handover", "agreement", "is_deleted", "deleted_at", "deleted_by",
  "delete_reason", "delete_reason_category",
];
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const NOISE = new Set([...NOISE_COLUMNS, ...NOISE_COLUMNS.map(camel)]);

/** The quote as recorded in history: everything but logs, tokens and app-internal (_*) fields. */
export function snapshotOf(quote) {
  const out = {};
  for (const [k, v] of Object.entries(quote || {})) {
    if (k.startsWith("_") || NOISE.has(k)) continue;
    out[k] = v;
  }
  return out;
}

// ── value helpers ────────────────────────────────────────────────────
const isBlank = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)
  || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
const isNumLike = (v) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));
// The database writes an empty number as 0 and an unset flag as false, so
// 0 / false read the same as blank.
const isNil = (v) => isBlank(v) || v === 0 || v === "0" || v === false;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/**
 * Same value for history purposes: blank, 0 and false are equal; "5" equals 5;
 * one instant in two time-stamp forms (…Z / …+00:00) is equal; objects
 * compare by content.
 */
export function sameValue(a, b) {
  if (isNil(a) && isNil(b)) return true;
  if (isBlank(a) || isBlank(b)) return false;
  if (typeof a === "string" && typeof b === "string" && ISO_TS.test(a) && ISO_TS.test(b)) return Date.parse(a) === Date.parse(b);
  if (isNumLike(a) && isNumLike(b)) return Math.abs(Number(a) - Number(b)) < 1e-9;
  if (typeof a === "object" || typeof b === "object") return stable(a) === stable(b);
  return String(a) === String(b);
}
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => !isBlank(v[k])).map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

const SYM = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "AED ", SGD: "S$" };
export const currencySymbol = (code) => SYM[(code || "INR").toUpperCase()] ?? `${code} `;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
/** Quote-level money is held in lakh (₹4.2L), as the register shows it. */
export function fmtLakh(v, code = "INR") {
  if (isBlank(v)) return "—";
  return `${currencySymbol(code)}${round2(v).toLocaleString("en-IN")}L`;
}
/** Line money is held in whole currency units. */
export function fmtMoney(v, code = "INR") {
  if (isBlank(v)) return "—";
  return `${currencySymbol(code)}${round2(v).toLocaleString("en-IN")}`;
}

// ── quote fields shown in the comparison ─────────────────────────────
// [key, label, kind]; kind: text | lakh | date | user | account | contact | long
export const QUOTE_FIELDS = [
  ["status", "Status", "text"],
  ["isFinal", "Final (locked)", "bool"],
  ["approvalStatus", "Approval", "text"],
  ["title", "Title", "text"],
  ["quoteNo", "Quote no.", "text"],
  ["version", "Version", "text"],
  ["accountId", "Account", "account"],
  ["contactId", "Contact", "contact"],
  ["owner", "Owner", "user"],
  ["currency", "Currency", "text"],
  ["validity", "Validity", "text"],
  ["expiryDate", "Valid until", "date"],
  ["sentDate", "Sent on", "date"],
  ["acceptedDate", "Accepted on", "date"],
  ["taxType", "Tax", "text"],
  ["placeOfSupply", "Place of supply", "text"],
  ["paymentTerms", "Payment terms", "text"],
  ["creditDays", "Credit days", "text"],
  ["billingFrequency", "Billing frequency", "text"],
  ["hosting", "Hosting", "text"],
  ["poNumber", "PO number", "text"],
  ["legalName", "Billed to", "text"],
  ["gstin", "GSTIN", "text"],
  ["notes", "Notes", "long"],
];
export const TOTAL_FIELDS = [
  ["subtotal", "Subtotal"],
  ["discount", "Discount"],
  ["taxAmount", "Tax"],
  ["total", "Total"],
];
// Pricing-builder (quote.hans) settings worth showing when they change.
export const HANS_SETTINGS = [
  ["saleMode", "Sale mode"], ["segment", "Segment"], ["plan", "Plan"], ["commercialModel", "Commercial model"],
  ["overallDiscountPct", "Overall discount %"], ["prepaymentApplicable", "Prepayment discount applied"],
  ["prepaymentDiscountPct", "Prepayment discount %"], ["showDiscount", "Discount shown to the customer"],
  ["showGst", "GST shown"], ["validDays", "Valid for (days)"], ["contractMonths", "Contract months"],
  ["addedUserRate", "Added-user rate"], ["customInstall", "Custom installation"], ["delivery", "Delivery"],
  ["milestones", "Payment milestones"], ["approvalLevel", "Approval level"], ["tcv", "Contract value (TCV)"],
];
/** "billingAddressSnapshot" → "Billing address snapshot". */
export const words = (k) => {
  const s = String(k).replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** A value in words: objects as "key: value, …", lists one item after another. */
export function valueText(v) {
  if (v === undefined || v === null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.length ? v.map((x) => (x && typeof x === "object" ? Object.values(x).filter((y) => !isBlank(y) && typeof y !== "object").join(" ") : String(x))).join("; ") : "—";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && !Number.isNaN(Date.parse(v))) {
    return new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  if (typeof v === "object" && !isBlank(v.label)) return String(v.label); // e.g. approval level
  if (typeof v === "object") {
    const parts = Object.entries(v).filter(([, y]) => !isBlank(y)).map(([k, y]) => `${words(k).toLowerCase()}: ${typeof y === "object" ? JSON.stringify(y) : y}`);
    return parts.length ? parts.join(", ") : "—";
  }
  return typeof v === "number" ? v.toLocaleString("en-IN") : String(v);
}
const SHOWN = new Set([...QUOTE_FIELDS.map((f) => f[0]), ...TOTAL_FIELDS.map((f) => f[0]), "items", "terms", "hans", "id", "supersedesQuoteId"]);

// ── line items ───────────────────────────────────────────────────────
/** One line in a common shape, for pricing-engine and custom quotes alike. */
export function lineOf(it) {
  const i = it || {};
  const name = i.name || i.description || i.chargeName || i.productCode || i.productId || "Line";
  const code = i.productCode || [i.productId, i.moduleId].filter(Boolean).join("/") || "";
  const unitPrice = i.unitPriceResolved ?? i.unitPrice ?? i.rate ?? i.price;
  let discount = "";
  if (!isBlank(i.discountPct) && Number(i.discountPct)) discount = `${round2(i.discountPct)}%`;
  else if (!isBlank(i.discountValue) && Number(i.discountValue)) discount = i.discountType === "pct" ? `${round2(i.discountValue)}%` : `${round2(i.discountValue)}`;
  // A catalogue line carries its own description under the product name;
  // a custom line's description is its name.
  const description = !isBlank(i.description) && i.description !== name ? String(i.description) : "";
  return {
    key: code || name, name, code, description,
    qty: isBlank(i.qty) ? "" : Number(i.qty),
    months: isBlank(i.months) ? "" : Number(i.months),
    unitPrice: isBlank(unitPrice) ? "" : round2(unitPrice),
    discount,
    lineTotal: isBlank(i.lineTotal ?? i.amount) ? "" : round2(i.lineTotal ?? i.amount),
  };
}
export const LINE_FIELDS = [["qty", "Qty"], ["months", "Months"], ["unitPrice", "Unit price"], ["discount", "Discount"], ["lineTotal", "Line total"]];
// Text of a line compared too (a matched line keeps its code, so a renamed or
// re-described catalogue line is a change, shown under the item).
export const LINE_TEXT_FIELDS = [["name", "Name"], ["description", "Description"]];

// Match lines by product code (or name); a code used twice is matched in order.
function keyed(items) {
  const seen = {};
  return (Array.isArray(items) ? items : []).map((it) => {
    const l = lineOf(it);
    const n = (seen[l.key] = (seen[l.key] || 0) + 1);
    return { ...l, mkey: `${l.key}#${n}` };
  });
}
export function diffLines(beforeItems, afterItems) {
  const a = keyed(beforeItems), b = keyed(afterItems);
  const bByKey = new Map(b.map((l) => [l.mkey, l]));
  const aKeys = new Set(a.map((l) => l.mkey));
  const rows = [];
  for (const l of a) {
    const m = bByKey.get(l.mkey);
    if (!m) { rows.push({ change: "removed", name: l.name, code: l.code, before: l, after: null, fields: [] }); continue; }
    const fields = [...LINE_FIELDS, ...LINE_TEXT_FIELDS].filter(([k]) => !sameValue(l[k], m[k])).map(([k]) => k);
    rows.push({ change: fields.length ? "changed" : "same", name: m.name, code: m.code, before: l, after: m, fields });
  }
  // Added lines go after the line they follow in the new quote.
  b.forEach((l, i) => {
    if (aKeys.has(l.mkey)) return;
    const prev = b.slice(0, i).reverse().find((x) => aKeys.has(x.mkey));
    const at = prev ? rows.findIndex((r) => r.before?.mkey === prev.mkey) + 1 : 0;
    let pos = at;
    while (pos < rows.length && rows[pos].change === "added") pos++;
    rows.splice(pos, 0, { change: "added", name: l.name, code: l.code, before: null, after: l, fields: [] });
  });
  return rows;
}

// ── terms ────────────────────────────────────────────────────────────
/** The T&C text as printed: the rep's edited text on an engine quote, else quote.terms. */
// The database keeps quote.terms as a list, split at ";" (db.js
// coerceToTextArray): read a typed string the same way so the two match.
export function termsTextOf(q) {
  if (q?.hans?.termsText) return String(q.hans.termsText).replace(/\r\n/g, "\n").trim();
  const t = q?.terms;
  const parts = Array.isArray(t) ? t.map((s) => String(s ?? "")) : String(t ?? "").split(/;/);
  return parts.map((s) => s.replace(/\r\n/g, "\n").trim()).filter(Boolean).join("\n");
}
/** Line-by-line comparison (longest common subsequence): [{op:"same"|"add"|"del", text}]. */
export function diffText(before, after) {
  const a = before ? before.split("\n") : [], b = after ? after.split("\n") : [];
  const n = a.length, m = b.length;
  if (n * m > 4e6) return [...a.map((text) => ({ op: "del", text })), ...b.map((text) => ({ op: "add", text }))];
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: "same", text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: "del", text: a[i++] });
    else out.push({ op: "add", text: b[j++] });
  }
  while (i < n) out.push({ op: "del", text: a[i++] });
  while (j < m) out.push({ op: "add", text: b[j++] });
  return out;
}

// ── the comparison ───────────────────────────────────────────────────
/**
 * Before → after for two quote snapshots (either may be a full quote row).
 * { fields:[{key,label,kind,before,after}], totals:[…], lines:[…], linesChanged,
 *   terms:{changed, ops}, other:[{key,before,after}], hasChanges }
 */
export function diffQuotes(before, after) {
  const a = snapshotOf(before), b = snapshotOf(after);
  const fields = QUOTE_FIELDS.filter(([k]) => !sameValue(a[k], b[k])).map(([key, label, kind]) => ({ key, label, kind, before: a[key], after: b[key] }));
  const totals = TOTAL_FIELDS.filter(([k]) => !sameValue(a[k], b[k])).map(([key, label]) => ({ key, label, before: a[key], after: b[key] }));
  const lines = diffLines(a.items, b.items);
  const linesChanged = lines.some((r) => r.change !== "same");
  const ta = termsTextOf(a), tb = termsTextOf(b);
  const terms = { changed: ta !== tb, ops: ta !== tb ? diffText(ta, tb) : [] };
  // Anything else that changed, compared only where both snapshots have it
  // (a database snapshot can carry columns the app never sets).
  const other = [];
  for (const k of Object.keys(b)) {
    if (SHOWN.has(k) || !(k in a)) continue;
    if (!sameValue(a[k], b[k])) other.push({ key: k, label: words(k), before: a[k], after: b[k] });
  }
  // Pricing-builder settings (sale mode, plan, segment …). Its own copies of
  // the totals are left out: the totals above already show them.
  const ha = a.hans && typeof a.hans === "object" ? a.hans : {}, hb = b.hans && typeof b.hans === "object" ? b.hans : {};
  for (const [k, label] of HANS_SETTINGS) {
    if (!sameValue(ha[k], hb[k])) other.push({ key: `hans.${k}`, label, before: ha[k], after: hb[k] });
  }
  return { fields, totals, lines, linesChanged, terms, other, hasChanges: !!(fields.length || totals.length || linesChanged || terms.changed || other.length) };
}

/** "1 line added, 2 lines changed" (empty when no line changed). */
export function linesSummary(lines) {
  const n = (c) => (lines || []).filter((r) => r.change === c).length;
  return [[n("added"), "added"], [n("removed"), "removed"], [n("changed"), "changed"]].filter(([c]) => c)
    .map(([c, w]) => `${c} line${c > 1 ? "s" : ""} ${w}`).join(", ");
}

/** One line for a timeline row or a change-log entry, e.g. "Status Draft → Sent · 1 line changed · Total ₹4.2L → ₹4.8L". */
export function summarizeDiff(d, { currency = "INR" } = {}) {
  if (!d || !d.hasChanges) return "No change to the quoted content";
  const parts = [];
  const f = (k) => d.fields.find((x) => x.key === k);
  if (f("status")) parts.push(`Status ${f("status").before || "—"} → ${f("status").after || "—"}`);
  if (f("isFinal")) parts.push(f("isFinal").after === true || f("isFinal").after === "true" ? "Marked FINAL (locked)" : "FINAL removed");
  if (f("approvalStatus")) parts.push(`Approval ${f("approvalStatus").before || "—"} → ${f("approvalStatus").after || "—"}`);
  const lines = linesSummary(d.lines);
  if (lines) parts.push(lines);
  const tot = d.totals.find((t) => t.key === "total");
  if (tot) parts.push(`Total ${fmtLakh(tot.before, currency)} → ${fmtLakh(tot.after, currency)}`);
  else if (d.totals.find((t) => t.key === "discount")) parts.push("Discount changed");
  if (d.terms.changed) parts.push("Terms edited");
  const rest = d.fields.filter((x) => !["status", "approvalStatus", "isFinal"].includes(x.key)).map((x) => x.label);
  if (rest.length) parts.push(`${rest.slice(0, 3).join(", ")}${rest.length > 3 ? ` +${rest.length - 3}` : ""} changed`);
  if (!parts.length && d.other.length) parts.push("Other details changed");
  return parts.join(" · ");
}

// ── reason written with a save ───────────────────────────────────────
/** The newest change-log entry this save added, as a short note (same rule as the trigger). */
export function versionNote(prevQuote, nextQuote) {
  const before = Array.isArray(prevQuote?.changeLog) ? prevQuote.changeLog.length : 0;
  const log = Array.isArray(nextQuote?.changeLog) ? nextQuote.changeLog : [];
  if (log.length <= before) return "";
  const e = log[log.length - 1] || {};
  return e.note || [e.field, [e.from, e.to].filter(Boolean).join(" → ")].filter(Boolean).join(": ");
}

// ── timeline for the History panel ───────────────────────────────────
/**
 * Every recorded state of the quotes in a revision chain, oldest first.
 * chain: quote rows (v1 … vN); versions: [{id, quoteId, changedAt, changedBy, kind, note, snapshot}].
 * A quote with no recorded state, or whose row has moved on from its last
 * recorded state (history not switched on yet, or a save still syncing),
 * gets a "current" entry built from the row itself.
 */
export function buildTimeline(chain, versions) {
  const out = [];
  for (const q of chain || []) {
    const own = (versions || []).filter((v) => v.quoteId === q.id).slice()
      .sort((x, y) => String(x.changedAt).localeCompare(String(y.changedAt)) || (Number(x.id) || 0) - (Number(y.id) || 0));
    own.forEach((v) => out.push({ ...v, version: v.snapshot?.version ?? q.version ?? 1, quoteNo: v.snapshot?.quoteNo || q.quoteNo || q.id }));
    const last = own[own.length - 1];
    if (!last || diffQuotes(last.snapshot, q).hasChanges) {
      out.push({ id: `current_${q.id}`, quoteId: q.id, changedAt: "", changedBy: "", kind: "current", note: "", snapshot: snapshotOf(q), version: q.version ?? 1, quoteNo: q.quoteNo || q.id });
    }
  }
  return out.map((e, i) => {
    const prev = i ? out[i - 1] : null;
    const d = prev ? diffQuotes(prev.snapshot, e.snapshot) : null;
    const summary = !prev ? (e.kind === "baseline" ? "History starts here" : e.kind === "current" ? "As it stands now" : "Quote created")
      : prev.quoteId !== e.quoteId ? `Revised from v${prev.version} · ${summarizeDiff(d, { currency: e.snapshot?.currency })}`
      : summarizeDiff(d, { currency: e.snapshot?.currency });
    return { ...e, seq: i, summary, unchanged: !!(d && !d.hasChanges) };
  });
}

/** Who made a change, in words. */
export function whoLabel(id, userName) {
  if (!id) return "Outside the app";
  if (id === "customer") return "Customer (accept link)";
  return (userName && userName(id)) || id;
}

// ── local test mode: snapshots kept in this browser ──────────────────
export const LOCAL_STORE_KEY = "smartcrm_quote_versions_v1";
const LOCAL_CAP = 200; // per quote

/**
 * Records a snapshot for every quote whose content changed since its last
 * recorded state. Returns { store, changed }. On the very first run every
 * quote is recorded as a baseline; a quote first seen later is "created".
 */
export function recordLocalVersions(store, quotes, { by = "", at = new Date().toISOString(), prevQuotes = [] } = {}) {
  const s = store && typeof store === "object" && store.quotes ? store : { started: "", quotes: {} };
  const firstRun = !s.started;
  const next = { started: s.started || at, quotes: { ...s.quotes } };
  const prevById = new Map((prevQuotes || []).map((q) => [q.id, q]));
  let changed = false, n = 0;
  for (const q of quotes || []) {
    if (!q?.id) continue;
    const list = next.quotes[q.id] || [];
    const last = list[list.length - 1];
    const snap = snapshotOf(q);
    if (last && !diffQuotes(last.snapshot, snap).hasChanges) continue;
    const kind = !last ? (firstRun ? "baseline" : "created") : "changed";
    // The customer's accept link writes a change-log entry by "customer".
    const prev = prevById.get(q.id);
    const log = Array.isArray(q.changeLog) ? q.changeLog : [];
    const newBy = log.length > (Array.isArray(prev?.changeLog) ? prev.changeLog.length : 0) ? log[log.length - 1]?.by : "";
    const entry = { id: `lv_${Date.parse(at) || 0}_${n++}`, quoteId: q.id, changedAt: at, changedBy: kind === "baseline" ? "" : newBy === "customer" ? "customer" : by, kind,
      note: kind === "changed" ? versionNote(prev, q) : "", snapshot: snap };
    next.quotes[q.id] = [...list, entry].slice(-LOCAL_CAP);
    changed = true;
  }
  return { store: next, changed };
}

/** All locally recorded versions for these quote ids. */
export function localVersionsFor(store, ids) {
  const want = new Set(ids || []);
  return Object.entries(store?.quotes || {}).filter(([id]) => want.has(id)).flatMap(([, list]) => list);
}
