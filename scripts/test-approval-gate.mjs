// Discount approval gate and the Approvals & Pricing console (9 Dec 2026).
// Rule: until a quote's discount is approved, the customer's account number is
// not issued and the quote is not billed. Sample data only.
// Run: node scripts/test-approval-gate.mjs
import {
  computeDiscountPct, legacyNeedsApproval, discountBlocker, largestDiscount, quoteIsForAccount,
  accountBlockers, accountActive, firstBillBlocker, billingRunHold, statusChangeBlocker,
} from "../src/lib/quotation/approvalGate.js";
import { consoleRows, consoleKpis, lineRows, quoteDiscounts, lastDecision, consoleBucket } from "../src/lib/quotation/approvalConsole.js";
import { billableAgreements, heldFromRun } from "../src/lib/billing/engine.js";

let pass = 0, fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};

const line = (code, list, disc, extra = {}) => ({ productCode: code, name: `Item ${code}`, unitPriceResolved: list, qty: 1, discountPct: disc, billingClass: "subscription", unit: "Month", lineTotal: list * (1 - disc / 100) * 12, ...extra });
const builder = (over = {}) => ({ id: "q1", quoteNo: "TST/SQ/0001", owner: "u_rep", createdDate: "2026-12-01", currency: "INR", status: "Draft", approvalStatus: "Pending",
  items: [line("A01", 10000, 15), line("A02", 5000, 0)], hans: { overallDiscountPct: 0, approvalLevel: { index: 0, label: "Line Manager", discountPct: 15 }, approvalReasons: ["discount 15% above the 10% cap"] },
  subtotal: 1.8, discount: 0.27, total: 1.53, ...over });

// ── The rule ──
check("pending quote is blocked", discountBlocker(builder()), "awaiting approval");
check("rejected quote is blocked", discountBlocker(builder({ approvalStatus: "Rejected" })), "approval was rejected");
check("approved quote is cleared", discountBlocker(builder({ approvalStatus: "Approved" })), "");
check("within limits is cleared", discountBlocker(builder({ approvalStatus: "Not Required" })), "");
const custom = { id: "c1", subtotal: 10, discount: 2.5, total: 7.5, status: "Draft", approvalStatus: "" };
check("custom quote discount %", computeDiscountPct(custom), 25);
check("custom quote over 20% needs approval", legacyNeedsApproval(custom), true);
check("custom quote over 20% is blocked until approved", discountBlocker(custom), "needs approval");
check("custom quote over 20% approved is cleared", discountBlocker({ ...custom, approvalStatus: "Approved" }), "");
check("custom quote under 20% is cleared", discountBlocker({ ...custom, discount: 1 }), "");
check("largest discount combines line and overall", largestDiscount(builder({ hans: { overallDiscountPct: 10 } })), 23.5);

// ── Manual status changes ──
check("can't mark a pending quote Accepted", statusChangeBlocker(builder(), "Accepted"), "awaiting approval");
check("can't mark a pending quote Sent", statusChangeBlocker(builder(), "Sent"), "awaiting approval");
check("can mark a pending quote Draft", statusChangeBlocker(builder(), "Draft"), "");
check("can mark an approved quote Accepted", statusChangeBlocker(builder({ approvalStatus: "Approved" }), "Accepted"), "");

// ── The account number ──
const opps = [{ id: "o1", accountId: "acc1" }];
const acc = { id: "acc1", name: "Sample Logistics", status: "Pending Approval", accountNo: "", sourceOppId: "o1" };
const accepted = builder({ status: "Accepted", accountId: "", oppId: "o1" });
check("quote found through its opportunity", quoteIsForAccount(accepted, acc, opps), true);
check("quote found through the account's source opportunity", quoteIsForAccount({ oppId: "o1" }, { id: "x", sourceOppId: "o1" }, []), true);
check("another account's quote is not found", quoteIsForAccount({ accountId: "acc2" }, acc, opps), false);
check("accepted, pending quote blocks the account number", accountBlockers(acc, [accepted], opps).map((b) => [b.quote.quoteNo, b.reason]), [["TST/SQ/0001", "awaiting approval"]]);
check("approved quote does not block", accountBlockers(acc, [{ ...accepted, approvalStatus: "Approved" }], opps).length, 0);
check("a draft quote awaiting approval blocks (deal won before acceptance)", accountBlockers(acc, [{ ...accepted, status: "Draft" }], opps).length, 1);
check("a draft whose discount was rejected does not block", accountBlockers(acc, [{ ...accepted, status: "Draft", approvalStatus: "Rejected" }], opps).length, 0);
check("an expired quote does not block", accountBlockers(acc, [{ ...accepted, status: "Expired" }], opps).length, 0);
check("a revised (superseded) quote does not block", accountBlockers(acc, [{ ...accepted, status: "Revised" }], opps).length, 0);
check("a deleted quote does not block", accountBlockers(acc, [{ ...accepted, isDeleted: true }], opps).length, 0);
check("no linked quote: nothing blocks", accountBlockers(acc, [], opps).length, 0);

// ── The first bill ──
const active = { ...acc, status: "Active", accountNo: "FIN-0042" };
check("account active only with its number", [accountActive(acc), accountActive({ ...acc, status: "Active" }), accountActive(active)], [false, false, true]);
check("no bill while the discount is pending", firstBillBlocker(accepted, active), "the discount is not approved (awaiting approval)");
check("no bill before Finance activates the account", firstBillBlocker({ ...accepted, approvalStatus: "Approved" }, acc), "Finance has not activated Sample Logistics with its account number yet");
check("bill once approved and activated", firstBillBlocker({ ...accepted, approvalStatus: "Approved" }, active), "");

// ── The monthly billing run ──
const agreement = { status: "Active", lines: [{ code: "A01", billingClass: "subscription", termMonths: 12, startDate: "2026-12-01", unitPrice: 8500, qty: 1 }], startDate: "2026-12-01" };
const running = { ...accepted, id: "q9", approvalStatus: "Approved", agreement };
const reEdited = { ...accepted, id: "q8", approvalStatus: "Pending", agreement };
const older = { ...accepted, id: "q7", approvalStatus: undefined, agreement };
check("re-edited agreement is held", billingRunHold(reEdited), "discount awaiting approval");
check("approved agreement is not held", billingRunHold(running), "");
check("older agreement with no approval field is not held", billingRunHold(older), "");
check("held agreements listed for the run", heldFromRun([running, reEdited, older]).map((q) => q.id), ["q8"]);
check("held agreement left out of the billable list", billableAgreements([reEdited], "2026-12").length, 0);

// ── The console ──
const users = [{ id: "u_rep", name: "Rep One" }, { id: "u_md", name: "MD One" }];
const decided = builder({ id: "q2", quoteNo: "TST/SQ/0002", approvalStatus: "Approved", approvedBy: "u_md", approvedAt: "2026-12-05T10:00:00Z",
  changeLog: [{ id: "l1", at: "2026-12-05T10:00:00Z", by: "u_md", field: "approvalStatus", from: "Pending", to: "Approved", note: "3-year term" }] });
const plain = builder({ id: "q3", quoteNo: "TST/SQ/0003", approvalStatus: "Not Required", items: [line("A02", 5000, 0)], hans: {} });
const revised = builder({ id: "q4", status: "Revised" });
const rows = consoleRows({ quotes: [plain, decided, builder({ approvalRequestedAt: "2026-12-04T09:00:00Z" }), revised], accounts: [], users, priceRows: [], catalog: [], today: "2026-12-09" });
check("console leaves out revised copies", rows.length, 3);
check("pending first", rows[0].bucket, "pending");
const dRow = rows.find((r) => r.id === "q2");
check("days waiting from the approval request", rows[0].days, 5);
check("pending row names the level and the reason", [rows[0].level, rows[0].reasons], ["Line Manager", "discount 15% above the 10% cap"]);
check("decided row names who and the note", [dRow.bucket, dRow.decidedBy, dRow.decidedAt, dRow.decisionNote], ["decided", "MD One", "2026-12-05", "3-year term"]);
check("last decision from the change log", lastDecision(decided).to, "Approved");
check("bucket of a quote within limits", consoleBucket(plain), "other");
const k = consoleKpis(rows, "2026-12-09");
check("average discount counts this month only", consoleKpis(rows, "2027-01-05").avgDiscount, 0);
check("kpis: one pending, oldest 5 days", [k.pending, k.oldestDays], [1, 5]);
check("kpis: average discount of discounted quotes", k.avgDiscount, 15);
const lr = lineRows(builder());
check("line: list, discount and offered rate", [lr[0].list, lr[0].discountPct, lr[0].offered], [10000, 15, 8500]);
check("line without discount offers the list rate", lr[1].offered, 5000);
const cl = lineRows({ items: [{ description: "Setup", qty: 2, mrp: 1000, discountType: "pct", discountValue: 10, unitPrice: 900, amount: 1800 }] })[0];
check("custom quote line: MRP is the list rate, unit price the offered rate", [cl.list, cl.discountPct, cl.offered, cl.amount], [1000, 10, 900, 1800]);
check("custom quote line without MRP: no discount", lineRows({ items: [{ description: "Setup", qty: 1, unitPrice: 500, amount: 500 }] })[0].discountPct, 0);
check("expired quote is not waiting", consoleBucket(builder({ status: "Expired" })), "other");
check("customer-rejected quote is not waiting", consoleBucket(builder({ status: "Rejected" })), "other");
const qd = quoteDiscounts(builder({ hans: { overallDiscountPct: 5, prepaymentDiscountPct: 3, amc: { deviations: ["AMC 15% instead of 20%"] } } }));
check("quote discounts and AMC changes", [qd.overallPct, qd.prepaymentPct, qd.amcChanges], [5, 3, ["AMC 15% instead of 20%"]]);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
