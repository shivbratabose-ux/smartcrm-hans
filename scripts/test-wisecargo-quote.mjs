// WiseCargo® quotation (9 Dec 2026): its own wording, features, notes and
// terms, and the outside-India payment and tax wording.
// Run: node scripts/test-wisecargo-quote.mjs
import { HANS_CATALOGUE, QUOTE_CONFIG } from "../src/data/quotationMasters.js";
import { INIT_PRODUCT_CATALOG } from "../src/data/seed.js";
import { computeLine, rowLineRules } from "../src/lib/quotation/pricingEngine.js";
import { billingClassOf } from "../src/lib/quotation/commercial.js";
import { quoteDocumentHtml, currencySymbol } from "../src/lib/quotation/quoteDocument.js";
import { wisecargoNotesText, isWiseCargoOnly } from "../src/lib/quotation/wisecargoNotes.js";
import { howToPay } from "../src/data/quoteContent.js";

let pass = 0, fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};

const rowOf = (c) => HANS_CATALOGUE.find((r) => r.code === c);
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

// items: [code, qty, unit price]. WiseCargo (P06) has no list price, so every test gives one.
function quoteFor(items, { currency = "INR", country = "India", hosting = "Hans" } = {}) {
  const international = country !== "India";
  const lines = items.map(([code, qty, unitPrice]) => {
    const p = rowOf(code);
    const line = { productCode: p.code, name: p.name, pricingModel: p.pricingModel, billingClass: billingClassOf(p), unit: p.unit, qty, months: 1, unitPriceResolved: unitPrice, discountPct: 0,
      ...rowLineRules(p, { qty, unitPrice, discountPct: 0, currency, fx: 1, customTotal: null }) };
    return { ...line, ...computeLine(line) };
  });
  const notes = wisecargoNotesText({ validDays: 7, international, hasSubscription: lines.some((l) => l.billingClass === "subscription") });
  const quote = {
    quoteNo: "DEL/SQ/0099/2627", createdDate: "2026-12-09", hosting, currency, status: "Draft", approvalStatus: "Not Required",
    items: lines.map((l) => ({ productCode: l.productCode, name: l.name, pricingModel: l.pricingModel, billingClass: l.billingClass, unit: l.unit, qty: l.qty, months: 1, unitPriceResolved: l.unitPriceResolved, discountPct: 0, lineTotal: l.lineTotal })),
    hans: { party: { name: "Sample Cargo Terminal", country }, currency, termsText: notes, billingFrequency: "Quarterly", milestones: [{ name: "With the purchase order", pct: 50 }, { name: "On go-live", pct: 50 }] },
  };
  return text(quoteDocumentHtml(quote, { priceRows: HANS_CATALOGUE, catalog: INIT_PRODUCT_CATALOG, config: QUOTE_CONFIG, autoPrint: false }));
}

console.log("Commercial notes");
check("WiseCargo with shared services counts; with another product it does not", [isWiseCargoOnly(["WiseCargo", "_services"]), isWiseCargoOnly(["_services"]), isWiseCargoOnly(["WiseCargo", "iCAFFE"])], [true, false, false]);
check("India, subscription", wisecargoNotesText({ validDays: 7, hasSubscription: true }).split("\n").map((l) => l.slice(0, 22)),
  ["1. This quotation is v", "2. GST at 18% is charg", "3. The subscription ri", "4. Charges of third-pa"]);
check("outside India: no GST, taxes borne by the customer", [/GST/.test(wisecargoNotesText({ international: true })), /withholding in your country is borne by you/.test(wisecargoNotesText({ international: true }))], [false, true]);

console.log("\nIndia, 1 site, hosted by Hans");
const a = quoteFor([["P06", 1, 150000], ["S01", 1, 500000], ["AS08", 1, 60]]);
check("about: WiseCargo's own text, hosted by Hans", [a.includes("WiseCargo® is Hans Infomatic's web-based air cargo management"), a.includes("hosted by Hans Infomatic: there is no server to buy")], [true, true]);
check("plan: what it is for, licence per site", [a.includes("What it is for Air cargo acceptance, warehouse and terminal operations"), a.includes("Licence Per site (airport, terminal or warehouse)")], [true, true]);
check("all eleven features print, DG and CASS among them", [a.includes("Dangerous goods acceptance (IATA DGR) and NOTOC"), a.includes("Interline prorate, billing and CASS settlement"), a.includes("MIS and financial dashboards")], [true, true, true]);
check("implementation: 20 days with tariff upload; training on acceptance, operations and revenue accounting", [a.includes("Within 20 working days: set-up, configuration, upload of your airline tariffs"), a.includes("10 days covering acceptance, operations and revenue accounting")], [true, true]);
check("notes: no 30 days, prepayment or AMC note", [/30 days|prepayment|AMC commences/.test(a), a.includes("valid for 7 days from its date")], [false, true]);
check("hosted: server row kept, no DSC server row", [a.includes("Server setup: not applicable, hosted by Hans Infomatic"), /DSC server/.test(a)], [true, false]);
check("requirements: interfaces from Schedule C", a.includes("Interfaces For the interfaces quoted: your message network addresses (Type-B)"), true);
check("terms: WiseCargo MSA, arbitration, cargo operations", [a.includes("msa-eula-wisecargo.html"), a.includes("Disputes are settled by arbitration seated in New Delhi"), a.includes("Cargo operations. Acceptance, screening")], [true, true, true]);
check("India: cheque / RTGS / NEFT", a.includes("RTGS or NEFT in favour of Hans Infomatic"), true);

console.log("\nIndia, self-hosted");
const b = quoteFor([["P06", 2, 150000], ["AS01", 1, 300000]], { hosting: "Client" });
check("about and implementation say own servers", [b.includes("This quotation is for deployment on your own servers"), b.includes("installation on your servers, configuration")], [true, true]);
check("server spec for self-hosting", b.includes("Hosted on your own servers: Windows Server 2019 or later"), true);

console.log("\nOutside India, US$");
const c = quoteFor([["P06", 1, 2000], ["S01", 1, 6000]], { currency: "USD", country: "United Arab Emirates" });
check("rates in US$, not a bare $", [c.includes("US$2,000"), / \$\d/.test(c)], [true, false]);
check("wire transfer, not cheque at New Delhi", [c.includes("International wire transfer (SWIFT) in US dollars"), c.includes("payable at New Delhi")], [true, false]);
check("no GST in the notes", /GST as applicable|GST at 18%/.test(c), false);

console.log("\nEvery product");
check("US$ on every quotation", [currencySymbol("USD"), currencySymbol("USD", { orbis: true }), currencySymbol("INR")], ["US$", "US$", "₹"]);
check("how to pay follows the customer's country", [/SWIFT/.test(howToPay({ international: true, company: "X" })), /RTGS/.test(howToPay({ company: "X" }))], [true, true]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
