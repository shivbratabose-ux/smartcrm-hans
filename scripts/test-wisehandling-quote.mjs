// WiseHandling® quotation wording (9 Dec 2026): its own about, plan, features,
// support, payment and notes, for SaaS per flight (WH13) and the perpetual licence (WH14).
// Run: node scripts/test-wisehandling-quote.mjs
import { HANS_CATALOGUE, QUOTE_CONFIG } from "../src/data/quotationMasters.js";
import { INIT_PRODUCT_CATALOG } from "../src/data/seed.js";
import { pricingSnapshot } from "../src/lib/quotation/agreements.js";
import { computeAmc } from "../src/lib/quotation/amc.js";
import { quoteDocumentHtml } from "../src/lib/quotation/quoteDocument.js";
import { wisehandlingNotesText, isWiseHandlingOnly } from "../src/lib/quotation/wisehandlingNotes.js";

let pass = 0, fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};
const row = (c) => HANS_CATALOGUE.find((r) => r.code === c);
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const CLASS = (r) => r.billingClass || (r.pricingModel === "Implementation" || r.pricingModel === "One-time Licence" ? "one_time" : /^PaaS|Per-transaction/.test(r.pricingModel) ? "transaction" : "subscription");

// items: [code, qty]: list price.
function docFor(items, { hosting = "Hans", international = false } = {}) {
  const lines = items.map(([code, qty]) => {
    const r = row(code), billingClass = CLASS(r);
    return { productCode: code, name: r.name, pricingModel: r.pricingModel, billingClass, unit: r.unit, unitPriceResolved: r.listPrice, qty, months: billingClass === "subscription" ? 12 : 1, discountPct: 0,
      pricing: pricingSnapshot(r), lineTotal: billingClass === "transaction" ? 0 : r.listPrice * qty * (billingClass === "subscription" ? 12 : 1) };
  });
  const notes = wisehandlingNotesText({ validDays: 7, international, perFlight: lines.some((l) => l.unit === "Flight"), licence: lines.some((l) => l.pricingModel === "One-time Licence") });
  const amc = computeAmc(lines.map((l) => ({ ...l, net: l.lineTotal })), { config: QUOTE_CONFIG, catalogue: HANS_CATALOGUE });
  const quote = { quoteNo: "DEL/SQ/0099/2627", createdDate: "2026-12-09", hosting, currency: international ? "USD" : "INR", exchangeRate: international ? 84 : undefined, status: "Draft", approvalStatus: "Not Required", items: lines,
    hans: { party: { name: "Sample Ground Handler", country: international ? "United Arab Emirates" : "India" }, international, currency: international ? "USD" : "INR", billingFrequency: "Monthly", hostingAsked: false, termsText: notes, amc,
      milestones: [{ name: "With the purchase order", pct: 50 }, { name: "On go-live", pct: 50 }] } };
  return text(quoteDocumentHtml(quote, { priceRows: HANS_CATALOGUE, catalog: INIT_PRODUCT_CATALOG, config: QUOTE_CONFIG, autoPrint: false }));
}

console.log("Commercial notes");
check("WiseHandling with shared services counts; with another product it does not", [isWiseHandlingOnly(["WiseHandling"]), isWiseHandlingOnly(["WiseHandling", "_services"]), isWiseHandlingOnly(["WiseHandling", "WiseCargo"])], [true, true, false]);
const saasNotes = wisehandlingNotesText({ perFlight: true });
check("SaaS: billed in arrears, subject to any minimum shown; no AMC, prepayment or 30 days", [/monthly in arrears/.test(saasNotes), /AMC|prepayment|30 days/.test(saasNotes)], [true, false]);
check("licence: AMC from year 2", /Annual maintenance \(AMC\) starts from year 2/.test(wisehandlingNotesText({ licence: true })), true);
check("outside India: no GST", [/GST/.test(wisehandlingNotesText({ international: true })), /withholding in your country/.test(wisehandlingNotesText({ international: true }))], [false, true]);

console.log("\nSaaS per flight (WH13)");
const a = docFor([["WH13", 3000], ["WH15", 10], ["WH16", 10]]);
check("product and subject: WiseHandling® Enterprise", [a.includes("Product WiseHandling® Enterprise"), a.includes("Subject: Quotation for WiseHandling® Enterprise")], [true, true]);
check("about: ground handling, as a service; no .NET or passenger and cargo operations", [a.includes("ground handling operations system for ground handling agents"), a.includes("as a service, charged per flight handled"), /\.NET|passenger, and cargo/.test(a)], [true, true, false]);
check("plan: model and what is included", [a.includes("Model Software as a service: a charge per flight handled, billed monthly in arrears"), a.includes("24x7 L1/L2 support")], [true, true]);
check("features: written ones, not pieces of the price row", [a.includes("Mobile app for ground staff"), a.includes("Unlimited users and stations Flight"), /Features included MIS/.test(a)], [true, false, false]);
check("support 24x7, not the business-hours helpdesk", [a.includes("Support 24x7 L1/L2 support, upgrades and statutory changes, included in the per-flight charge."), a.includes("Helpdesk from 9:30 am")], [true, false]);
check("roll-out station by station; no 'migrating master data' or '2 hours a day'", [a.includes("Roll-out Phased, station by station"), /migrating master data|2 hours a day/.test(a)], [true, false]);
check("payment: per-flight charges in arrears", a.includes("Per-flight charges Invoiced monthly in arrears"), true);
check("ground staff devices; demonstration on your own flights; no DSC row", [a.includes("Ground staff Smartphones or tablets"), a.includes("a demonstration on your own flights"), a.includes("DSC server licence")], [true, true, false]);

console.log("\nPerpetual licence (WH14)");
const b = docFor([["WH14", 1], ["WH15", 10], ["WH16", 10], ["WH20", 1], ["WH21", 1], ["WH22", 1]]);
check("the plan is the licence, not the hosting row", [b.includes("Plan WiseHandling® Enterprise"), b.includes("Model Perpetual enterprise licence"), b.includes("Plan Hosting on"), b.includes("(web-based SaaS)")], [true, true, false, false]);
check("about: licence with AMC from year 2, hosting charged separately", [b.includes("perpetual enterprise licence of WiseHandling® for your own operations, with annual maintenance (AMC) from year 2"), b.includes("charged separately below")], [true, true]);
check("the 20% AMC prints under the prices", [b.includes("Annual maintenance (AMC) from contract year 2"), b.includes("Per year, 20% of the licence fee")], [true, true]);
check("support under warranty, then AMC; payment lists recurring charges and AMC", [b.includes("Support In year 1 under warranty"), b.includes("Recurring charges Billed monthly in advance"), b.includes("Annual maintenance (AMC) Billed annually in advance, from year 2.")], [true, true, true]);
const c = docFor([["WH14", 1], ["WH11", 5]]);
check("licence with change requests per man-day: no per-flight payment terms", [c.includes("Per-flight charges"), c.includes("Variable charges Invoiced monthly in arrears on actual use")], [false, true]);
check("on the customer's servers: about says so", docFor([["WH14", 1]], { hosting: "Client" }).includes("runs on infrastructure that you host and manage"), true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
