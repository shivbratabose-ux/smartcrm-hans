// Discount approval as a gate (9 Dec 2026): one set of rules for the Quotations
// list, the Approvals & Pricing console, and every step after a quote is
// accepted. Rule: until a quote's discount is approved, the customer's account
// number is not issued and the quote is not billed.
//
// The rule is the send gate's (sendBlockedReason): a quote is cleared when its
// approval is not Pending or Rejected and, if the older thresholds call for
// approval, it was Approved. Pure: tested in scripts/test-approval-gate.mjs.
import { QUOTE_APPROVAL_THRESHOLDS } from "../../data/seed.js";
import { sendBlockedReason } from "./docNumbers.js";
import { maxEffectiveDiscount } from "./commercial.js";

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const live = (q) => q && !q.isDeleted;

/** Discount % of an older (custom) quote: discount over subtotal. */
export const computeDiscountPct = (q) => {
  const sub = n(q?.subtotal), disc = n(q?.discount);
  return sub > 0 ? +((disc / sub) * 100).toFixed(1) : 0;
};

/** The older thresholds (discount above 20%, or a total above ₹500 lakh). */
export const legacyNeedsApproval = (q, t = QUOTE_APPROVAL_THRESHOLDS) =>
  computeDiscountPct(q) > t.discountPct || n(q?.total) > t.totalValue;

/** Why the quote's discount is not cleared yet, or "" when it is. */
export const discountBlocker = (q) => (q ? sendBlockedReason(q, legacyNeedsApproval(q)) : "");

/** The quote's largest effective discount %: line and overall discount together. */
export const largestDiscount = (q) =>
  q?.hans ? maxEffectiveDiscount(q.items || [], n(q.hans.overallDiscountPct)) : computeDiscountPct(q);

/** Is this quote for this account? Directly, or through its opportunity (a new
 *  customer's quote is saved before the account exists, so it carries only the opp). */
export function quoteIsForAccount(q, account, opps = []) {
  if (!q || !account) return false;
  if (q.accountId && q.accountId === account.id) return true;
  if (q.oppId && account.sourceOppId && q.oppId === account.sourceOppId) return true;
  return !!q.oppId && (opps || []).some((o) => o && o.id === q.oppId && o.accountId === account.id);
}

/** The account's quotes holding up its account number: [{ quote, reason }].
 *  An accepted quote whose discount is not cleared, and any open quote still
 *  awaiting approval (the deal can be marked Won before the quote is accepted).
 *  A draft whose discount was rejected does not hold it: the rep revises it. */
export function accountBlockers(account, quotes = [], opps = []) {
  const OPEN = ["Draft", "Sent", "Under Review"];
  return (quotes || [])
    .filter((q) => live(q) && quoteIsForAccount(q, account, opps)
      && (q.status === "Accepted" || (OPEN.includes(q.status || "Draft") && q.approvalStatus === "Pending")))
    .map((q) => ({ quote: q, reason: discountBlocker(q) }))
    .filter((x) => x.reason);
}

/** Has the account been activated by Finance, with its account number? */
export const accountActive = (a) => !!a && !a.isDeleted && a.status === "Active" && !!String(a.accountNo || "").trim();

/** Why the first bill cannot be raised for this quote, or "". */
export function firstBillBlocker(q, account) {
  const d = discountBlocker(q);
  if (d) return `the discount is not approved (${d})`;
  if (!account) return "the customer account is not linked to this quote";
  if (!accountActive(account)) return `Finance has not activated ${account.name || "the account"} with its account number yet`;
  return "";
}

/** Held from the monthly billing run: only a quote whose approval is explicitly
 *  Pending or Rejected (e.g. re-edited after acceptance). Older running agreements
 *  are not stopped for want of an account number. */
export const billingRunHold = (q) =>
  q && (q.approvalStatus === "Pending" || q.approvalStatus === "Rejected") ? `discount ${q.approvalStatus === "Pending" ? "awaiting approval" : "approval rejected"}` : "";

/** May the quote be marked Sent or Accepted by hand? "" when it may. */
export const statusChangeBlocker = (q, nextStatus) =>
  ["Sent", "Under Review", "Accepted"].includes(nextStatus) ? discountBlocker(q) : "";
