// Rows for the Approvals & Pricing console (9 Dec 2026): every quote with its
// pricing, the ones awaiting a discount decision first. Pure: tested in
// scripts/test-approval-gate.mjs.
//   ctx = { quotes, accounts, users, priceRows, catalog, today }
import { customerOf, quoteCommitted, productOf } from "../billing/reports.js";
import { discountBlocker, largestDiscount } from "./approvalGate.js";

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v) => Math.round(n(v) * 100) / 100;
const iso = (d) => String(d || "").slice(0, 10);
const daysBetween = (from, to) => {
  const a = Date.parse(`${iso(from)}T00:00:00Z`), b = Date.parse(`${iso(to)}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / 86400000)) : 0;
};
const userName = (ctx, id) => (ctx.users || []).find((u) => u.id === id)?.name || id || "";

/** The last approval decision in the quote's change log: { by, at, to, note } or null. */
export function lastDecision(q) {
  const log = (q?.changeLog || []).filter((e) => e && e.field === "approvalStatus" && (e.to === "Approved" || e.to === "Rejected"));
  return log.length ? log[log.length - 1] : null;
}

/** Which tab a quote sits on. Expired, customer-rejected and superseded quotes
 *  never wait for a decision. Also drives the sidebar badge. */
export function consoleBucket(q) {
  const closed = ["Expired", "Rejected", "Revised"].includes(q.status);
  if (!closed && (q.approvalStatus === "Pending" || (discountBlocker(q) && q.approvalStatus !== "Rejected"))) return "pending";
  if (q.approvalStatus === "Approved" || q.approvalStatus === "Rejected") return "decided";
  return "other";
}

/** One row per live, current quote (superseded revisions left out). */
export function consoleRows(ctx) {
  const today = iso(ctx.today);
  return (ctx.quotes || []).filter((q) => q && !q.isDeleted && q.status !== "Revised").map((q) => {
    const products = q.hans ? [...new Set((q.items || []).map((l) => productOf(ctx, l.productCode)))] : [q.product || "Custom quote"];
    const since = iso(q.approvalRequestedAt || q.createdDate);
    const d = lastDecision(q);
    const bucket = consoleBucket(q);
    return {
      id: q.id, quoteNo: q.quoteNo || q.id, title: q.title || "", customer: customerOf(ctx, q), owner: q.owner, ownerName: userName(ctx, q.owner),
      products: products.join(", "), currency: q.currency || "INR", value: r2(quoteCommitted(q)), discount: largestDiscount(q),
      level: q.hans?.approvalLevel?.label || (bucket === "pending" ? "Approver" : ""), reasons: (q.hans?.approvalReasons || []).join("; "),
      status: q.status || "Draft", approvalStatus: q.approvalStatus || "Not Required", blocker: discountBlocker(q), bucket,
      since, days: bucket === "pending" ? daysBetween(since, today) : 0,
      decidedBy: d ? userName(ctx, d.by) : userName(ctx, q.approvedBy), decidedAt: iso(d?.at || q.approvedAt), decisionNote: d?.note || q.approvalNotes || q.rejectedReason || "",
      createdDate: iso(q.createdDate),
    };
  }).sort((a, b) => (a.bucket === "pending") === (b.bucket === "pending") ? (b.days - a.days || String(b.createdDate).localeCompare(String(a.createdDate))) : a.bucket === "pending" ? -1 : 1);
}

/** The quote's lines with list and offered rates. Custom quotes have no price-book lines. */
export function lineRows(q) {
  // Custom quote lines (Quotations recalc): list = MRP when given, offered = unit price.
  if (!q?.hans) return (q?.items || []).map((l, i) => {
    const mrp = n(l.mrp), offered = n(l.unitPrice), list = mrp > 0 ? mrp : offered;
    const disc = list > 0 ? Math.round((1 - offered / list) * 10000) / 100 : 0;
    return { no: i + 1, name: l.chargeName || l.description || "Item", code: "", qty: n(l.qty), unit: l.unit || "", list: r2(list), discountPct: Math.max(0, disc),
      offered: r2(offered), amount: r2(l.amount), cls: "" };
  });
  return (q.items || []).map((l, i) => {
    const list = n(l.unitPriceResolved), disc = Math.min(100, Math.max(0, n(l.discountPct)));
    return { no: l.lineNo || i + 1, name: l.name || l.productCode, code: l.productCode || "", qty: n(l.qty), unit: l.unit || "", list: r2(list), discountPct: disc,
      offered: r2(list * (1 - disc / 100)), amount: r2(n(l.lineTotal)), cls: l.billingClass || "" };
  });
}

/** The quote-level discounts and totals shown under the lines. */
export function quoteDiscounts(q) {
  const h = q?.hans || {};
  return {
    overallPct: n(h.overallDiscountPct), prepaymentPct: h.prepaymentApplicable === false ? 0 : n(h.prepaymentDiscountPct), largestPct: largestDiscount(q),
    subtotal: h.subtotal != null ? r2(h.subtotal) : r2(n(q?.subtotal) * 1e5), discount: h.overallDiscount != null ? r2(n(h.overallDiscount) + n(h.prepaymentDisc)) : r2(n(q?.discount) * 1e5),
    committed: r2(quoteCommitted(q || {})), amcChanges: (h.amc?.deviations || []).length ? h.amc.deviations : [],
  };
}

/** Header figures for the console. Average discount: quotes created this month. */
export function consoleKpis(rows, today = "") {
  const pending = rows.filter((r) => r.bucket === "pending");
  const month = iso(today).slice(0, 7);
  const discounted = rows.filter((r) => r.discount > 0 && (!month || String(r.createdDate).slice(0, 7) === month));
  return {
    pending: pending.length, pendingValue: r2(pending.reduce((s, r) => s + r.value, 0)), oldestDays: pending.reduce((m, r) => Math.max(m, r.days), 0),
    avgDiscount: discounted.length ? Math.round((discounted.reduce((s, r) => s + r.discount, 0) / discounted.length) * 10) / 10 : 0,
  };
}
