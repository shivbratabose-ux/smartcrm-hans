// WiseCCS® quotation wording (9 Dec 2026): its own about, plan, features,
// contract term, support, payment and notes, for each of its three models.
// Run: node scripts/test-wiseccs-quote.mjs
import { HANS_CATALOGUE, QUOTE_CONFIG } from "../src/data/quotationMasters.js";
import { INIT_PRODUCT_CATALOG } from "../src/data/seed.js";
import { pricingSnapshot } from "../src/lib/quotation/agreements.js";
import { quoteDocumentHtml } from "../src/lib/quotation/quoteDocument.js";
import { wiseccsNotesText, isWiseCcsOnly } from "../src/lib/quotation/wiseccsNotes.js";

let pass = 0, fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};
const row = (c) => HANS_CATALOGUE.find((r) => r.code === c);
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

// items: [code, qty, months?]: list price, the row's own contract term unless given.
function docFor(items, { hosting = "Hans", hostingAsked = false } = {}) {
  const lines = items.map(([code, qty, months]) => {
    const r = row(code);
    return { productCode: code, name: r.name, pricingModel: r.pricingModel, billingClass: r.billingClass, unit: r.unit, unitPriceResolved: r.listPrice, qty, months: months || r.termMonths, discountPct: 0,
      monthlyMinimum: r.monthlyMinimum || 0, minimumMode: r.minimumMode, differentialSharePct: r.differentialSharePct, billTo: r.billTo, pricing: pricingSnapshot(r),
      lineTotal: r.billingClass === "subscription" ? r.listPrice * qty * (months || r.termMonths) : 0 };
  });
  const hasTrade = lines.some((l) => l.billTo === "trade");
  const notes = wiseccsNotesText({ validDays: 7, hasTrade, hasInvoiced: lines.some((l) => l.billTo !== "trade") });
  const quote = { quoteNo: "DEL/SQ/0099/2627", createdDate: "2026-12-09", hosting, currency: "INR", status: "Draft", approvalStatus: "Not Required", items: lines,
    hans: { party: { name: "Sample Airport Cargo Terminal", country: "India" }, currency: "INR", billingFrequency: "Monthly", hostingAsked, termsText: notes } };
  return text(quoteDocumentHtml(quote, { priceRows: HANS_CATALOGUE, catalog: INIT_PRODUCT_CATALOG, config: QUOTE_CONFIG, autoPrint: false }));
}

console.log("Commercial notes");
check("WiseCCS with shared services counts; with another product it does not", [isWiseCcsOnly(["WiseCCS"]), isWiseCcsOnly(["WiseCCS", "_services"]), isWiseCcsOnly(["WiseCCS", "WiseCargo"])], [true, true, false]);
const trsNotes = wiseccsNotesText({ hasTrade: true });
check("TRS: GST on the trade's charges, not on fees invoiced to the operator", [/charged to the trade/.test(trsNotes), /fees invoiced to you/.test(trsNotes)], [true, false]);
check("hybrid or SaaS: GST on the fees invoiced", /GST at 18% is charged in addition on the fees invoiced to you/.test(wiseccsNotesText({ hasInvoiced: true })), true);
check("outside India: no GST", [/GST/.test(wiseccsNotesText({ international: true, hasTrade: true, hasInvoiced: true })), /withholding in your country/.test(wiseccsNotesText({ international: true }))], [false, true]);

console.log("\nModel 1: TRS");
const a = docFor([["CC05", 6000], ["CC06", 2000], ["CC07", 2000]]);
check("about: a neutral data exchange hub, hosted by Hans", [a.includes("WiseCCS® is Hans Infomatic's web-based cargo community system: a neutral data exchange hub"), a.includes("WiseCCS® is hosted by Hans Infomatic")], [true, true]);
check("plan: WiseCCS®, the model and what is included", [a.includes("Plan WiseCCS®"), a.includes("Model Transaction-based revenue sharing: billed by Hans Infomatic to the trade"), a.includes("Included Hosting on Hans cloud, onboarding, on-site training and 24x7 support")], [true, true, true]);
check("contract term: 84 months (7 years)", a.includes("Contract term 84 months (7 years)"), true);
check("features: the community features, not pieces of the price row", [a.includes("Customs integration (ICEGATE in India)"), a.includes("Dwell time analytics"), /Features included[^]*Hosting on Hans cloud Onboarding/.test(a)], [true, true, false]);
check("support: 24x7, not the business-hours helpdesk", [a.includes("Support 24x7 support, included in the transaction-based model."), a.includes("Helpdesk from 9:30 am")], [true, false]);
check("payment: collected from the trade, share paid within 15 days; no cheque, no 'not refundable'", [a.includes("Charges to the trade Collected by Hans Infomatic from each user's pre-deposit account"), a.includes("Your revenue share Paid within 15 days"), /payable at New Delhi|not refundable/.test(a)], [true, true, false]);
check("notes: no 30 days, prepayment, AMC or 'recurring fees billed in advance'", [/30 days|prepayment|AMC commences|Recurring fees billed in advance/.test(a), a.includes("valid for 7 days from its date")], [false, true]);
check("onboarding 25 working days; training 8 days at the terminal", [a.includes("Within 25 working days: community onboarding"), a.includes("8 days at the terminal")], [true, true]);

console.log("\nModel 2: hybrid");
const b = docFor([["CC08", 20000], ["CC09", 20000]]);
check("plan and term", [b.includes("Model Hybrid: a fixed monthly fee and a charge per transaction"), b.includes("Contract term 60 months (5 years)")], [true, true]);
check("unit stays upper case: per SB / BOE", [b.includes("Per SB / BOE"), b.includes("Per sb / boe")], [true, false]);
check("payment: monthly fees with the adjustment, and how to pay", [b.includes("Monthly fees Invoiced monthly: the fixed fee with the month's adjustment"), b.includes("RTGS or NEFT")], [true, true]);
check("notes: GST on fees invoiced to you", b.includes("GST at 18% is charged in addition on the fees invoiced to you"), true);

console.log("\nModel 3: SaaS without infrastructure");
const c = docFor([["CC10", 1], ["CC11", 1]], { hosting: "Client", hostingAsked: true });
check("plan: WiseCCS®, not the domestic terminal's row", [c.includes("Plan WiseCCS®"), c.includes("Plan WiseCCS SaaS without infrastructure")], [true, false]);
check("you host: about, plan and support", [c.includes("on infrastructure that you host and manage"), c.includes("you host and manage the infrastructure"), c.includes("Support L2/L3 application support and product maintenance")], [true, true, true]);
check("a rep's own term prints instead of the row's", docFor([["CC10", 1, 36]], { hosting: "Client", hostingAsked: true }).includes("Contract term 36 months (3 years)"), true);
check("terms link to the WiseCCS MSA", c.includes("msa-eula-wiseccs.html"), true);

console.log("\nOther products");
check("no contract term on a product without one", docFor([["CC05", 10]]).includes("Contract term") && !text(quoteDocumentHtml({ quoteNo: "X", createdDate: "2026-12-09", hosting: "Hans", currency: "INR", items: [{ productCode: "AS08", name: "eAWB Transmission", pricingModel: "Per-transaction", unit: "AWB", unitPriceResolved: 60, qty: 1, months: 1 }], hans: { party: { name: "X", country: "India" } } }, { priceRows: HANS_CATALOGUE, catalog: INIT_PRODUCT_CATALOG, config: QUOTE_CONFIG, autoPrint: false })).includes("Contract term"), true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
